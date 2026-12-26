import { mkdir, readdir, rm } from 'node:fs/promises';
import { basename } from 'node:path';
import { settled, SYSTEM_WATCH, type DirectoryWatcher, type Settled, type WatchSeams } from '@adecore/agents';
import { Serializer } from '@adecore/utils/async';
import type { ProjectView } from '@ruimte/contracts';
import { ClientSinks } from '../client-sinks.ts';
import { errorText } from '../error-text.ts';
import type { SessionEvent, SessionSink } from '../wire.ts';
import { ProjectError } from './project-error.ts';
import {
    tooNewMessage,
    viewFilePathIn,
    viewFilePathOf,
    viewIdOfFile,
    watchDirectories,
    WATCH_SETTLE_MS,
    type JsonDocumentRead,
    type JsonDocumentReadOptions
} from './project-files.ts';
import type { ProjectPlace, ProjectStore, ProjectViewFiles } from './project-store.ts';

interface OpenFile {
    rev: number;
    // The exact text last written or read, so the watcher can tell our own write from someone else's.
    lastText: string;
}

interface OpenProjectFiles {
    dir: string;
    privateDir: string;
    watchers: DirectoryWatcher[];
    settles: Map<string, Settled>;
    open: Map<string, OpenFile>;
    /* The clients that have each view open; its record stays until the last of them lets go. */
    holders: Map<string, Set<string>>;
}

/* Everything one kind of view file decides for itself; the store below does the rest, the same for a drawing and a diagram. */
export interface ViewFileKind<TDocument extends TContent & { rev: number }, TContent> {
    /* Names the kind in messages and in the path of its files. */
    noun: 'drawing' | 'diagram';
    /* The version this Ruimte writes, so a file that says a higher one can be named in the refusal. */
    version: number;
    /* Where the files of shared views sit, and where the ones of private views sit beside it. */
    dirOf(documentPath: string): string;
    privateDirOf(documentPath: string): string;
    read(path: string, options?: JsonDocumentReadOptions): Promise<JsonDocumentRead<TDocument>>;
    write(path: string, document: TDocument): Promise<string>;
    /* Only the fields of the document, so a payload never carries anything else into the file. */
    documentOf(content: TContent, rev: number): TDocument;
    empty: TDocument;
    /* Whether a view is of this kind: by the open project's own record, and in a document read from disk. */
    isViewOf(projects: ProjectStore, projectId: string, viewId: string): boolean;
    isView(view: ProjectView): boolean;
    /* What a save refuses before it writes, or null when the content is fine. */
    problemIn(content: TContent): string | null;
    changed(projectId: string, viewId: string, document: TDocument): SessionEvent;
    /* The refusals, each under its own code, since a client tells a drawing from a diagram by it. */
    projectNotFound(message: string): Error;
    notFound(message: string): Error;
    invalid(message: string): Error;
    revConflict(message: string): Error;
}

/*
 * The files of every open project of one kind: one file per view under `.ruimte/<kind>`, with the
 * rev discipline of the project file. It watches that directory itself, because a non-recursive
 * watch on `.ruimte` does not reliably report a write one level down on macOS.
 */
export abstract class ProjectViewFileStore<TDocument extends TContent & { rev: number }, TContent> implements ProjectViewFiles {
    protected readonly projects: ProjectStore;
    protected readonly kind: ViewFileKind<TDocument, TContent>;
    private readonly sinks = new ClientSinks((clientId) => this.letGo(clientId));
    private readonly states = new Map<string, OpenProjectFiles>();
    // One file operation at a time, so a client's save and an agent's write never interleave on a rev.
    private readonly writes = new Serializer();

    private readonly seams: WatchSeams;

    constructor(projects: ProjectStore, kind: ViewFileKind<TDocument, TContent>, seams: WatchSeams = SYSTEM_WATCH) {
        this.projects = projects;
        this.kind = kind;
        this.seams = seams;
    }

    get noun(): 'drawing' | 'diagram' {
        return this.kind.noun;
    }

    subscribe(clientId: string, sink: SessionSink): () => void {
        return this.sinks.subscribe(clientId, sink);
    }

    /*
     * What is on disk for this view, or an empty document when nothing is: a view nobody touched
     * leaves no file behind, so opening one never writes. `clientId` holds the view until it closes it or goes.
     */
    open(projectId: string, viewId: string, clientId: string | null = null): Promise<TDocument> {
        return this.lockedInPlace(projectId, async () => {
            const state = await this.stateOf(projectId, viewId);
            const outcome = await this.kind.read(this.pathOf(projectId, viewId));
            if (outcome.kind === 'invalid') {
                throw this.kind.invalid(outcome.message);
            }
            /* Refused rather than opened empty: an empty document here would be written over the
               newer file by the first save, and that file is someone's work. */
            if (outcome.kind === 'too-new') {
                throw this.kind.invalid(tooNewMessage(this.kind.noun, outcome.version, this.kind.version));
            }
            if (outcome.kind === 'corrupt') {
                console.warn(`Set aside a ${this.kind.noun} that would not parse: ${outcome.setAside}`);
            }
            if (clientId !== null) {
                state.holders.set(viewId, (state.holders.get(viewId) ?? new Set()).add(clientId));
            }
            if (outcome.kind !== 'ok') {
                state.open.set(viewId, { rev: 0, lastText: '' });
                return this.kind.empty;
            }
            state.open.set(viewId, { rev: outcome.document.rev, lastText: outcome.text });
            return outcome.document;
        });
    }

    save(projectId: string, viewId: string, baseRev: number, content: TContent, origin: string | null = null): Promise<number> {
        return this.lockedInPlace(projectId, async () => {
            const state = await this.stateOf(projectId, viewId);
            const current = state.open.get(viewId) ?? { rev: 0, lastText: '' };
            if (baseRev !== current.rev) {
                throw this.kind.revConflict(`The ${this.kind.noun} is at rev ${current.rev}, the save was based on ${baseRev}`);
            }
            const problem = this.kind.problemIn(content);
            if (problem) {
                throw this.kind.invalid(problem);
            }
            const path = this.pathOf(projectId, viewId);
            // Never over a write the watcher has not reported yet: that one is taken in and the save refused.
            const onDisk = await this.kind.read(path, { setAside: false });
            if (onDisk.kind === 'too-new') {
                throw this.kind.invalid(tooNewMessage(this.kind.noun, onDisk.version, this.kind.version));
            }
            if (onDisk.kind === 'invalid') {
                throw this.kind.invalid(onDisk.message);
            }
            if (onDisk.kind === 'unreadable' || onDisk.kind === 'corrupt') {
                throw this.kind.revConflict(`The ${this.kind.noun} changed on disk and could not be read`);
            }
            if (onDisk.kind === 'ok' && onDisk.text !== current.lastText) {
                this.takeOutsideEdit(projectId, state, viewId, onDisk.document, onDisk.text);
                throw this.kind.revConflict(`The ${this.kind.noun} changed on disk; it is now at rev ${onDisk.document.rev}`);
            }
            const document = this.kind.documentOf(content, current.rev + 1);
            const text = await this.kind.write(path, document);
            state.open.set(viewId, { rev: document.rev, lastText: text });
            this.emit(this.kind.changed(projectId, viewId, document), origin);
            return document.rev;
        });
    }

    /* A duplicated view starts from the same content at rev 0; ids are unique inside a file only. */
    copy(projectId: string, from: string, to: string): Promise<void> {
        return this.lockedInPlace(projectId, async () => {
            const state = await this.stateOf(projectId, to);
            const outcome = await this.kind.read(this.pathOf(projectId, from), { setAside: false });
            if (outcome.kind === 'missing') {
                // Nothing was ever saved for the source, so the copy has nothing to be.
                return;
            }
            if (outcome.kind !== 'ok') {
                throw this.unreadable(outcome);
            }
            const text = await this.kind.write(this.pathOf(projectId, to), this.kind.documentOf(outcome.document, 0));
            state.open.set(to, { rev: 0, lastText: text });
        });
    }

    /*
     * What an agent reads: the document of a view, open or not, or null when the project has no view
     * of this kind under that id or its file is not one. Unlike `open` it never sets a broken file aside.
     */
    async read(projectId: string, viewId: string): Promise<TDocument | null> {
        const place = await this.projects.place(projectId).catch(() => null);
        if (!place || !this.holds(place, viewId)) {
            return null;
        }
        const outcome = await this.kind.read(this.pathIn(place, viewId), { setAside: false });
        if (outcome.kind === 'missing') {
            return this.kind.empty;
        }
        return outcome.kind === 'ok' ? outcome.document : null;
    }

    /* This client no longer shows the view; outside edits are followed for as long as another one does. */
    close(projectId: string, viewId: string, clientId: string): void {
        const holders = this.states.get(projectId)?.holders.get(viewId);
        holders?.delete(clientId);

        if (holders === undefined || holders.size === 0) {
            this.forget(projectId, viewId);
        }
    }

    private letGo(clientId: string): void {
        for (const [projectId, state] of this.states) {
            for (const [viewId, holders] of state.holders) {
                if (holders.has(clientId)) {
                    this.close(projectId, viewId, clientId);
                }
            }
        }
    }

    private forget(projectId: string, viewId: string): void {
        const state = this.states.get(projectId);
        state?.open.delete(viewId);
        state?.holders.delete(viewId);
    }

    /* Where this view's file belongs right now, which is the side of the folder its view is on. */
    private pathOf(projectId: string, viewId: string): string {
        return viewFilePathOf(this.projects.documentPathOf(projectId), this.kind.noun, viewId, this.projects.isSharedView(projectId, viewId) ? [viewId] : []);
    }

    async removeOrphans(projectId: string, path: string, keep: Set<string>): Promise<void> {
        // Both sides of the folder: a view that was shared once may have left its file on either.
        for (const dir of [this.kind.dirOf(path), this.kind.privateDirOf(path)]) {
            let names: string[];
            try {
                names = await readdir(dir);
            } catch {
                continue;
            }
            for (const name of names) {
                const viewId = viewIdOfFile(name);
                if (!viewId || keep.has(viewId)) {
                    continue;
                }
                await rm(viewFilePathIn(dir, viewId), { force: true });
                this.forget(projectId, viewId);
            }
        }
    }

    async watchAgain(projectId: string): Promise<void> {
        const state = this.states.get(projectId);
        if (!state) {
            return;
        }
        await this.makeFolders(state);
        if (this.states.get(projectId) !== state) {
            return;
        }
        for (const watcher of state.watchers) {
            watcher.close();
        }
        this.startWatching(projectId, state);
        // What changed while the old watcher was deaf.
        for (const viewId of state.open.keys()) {
            this.settleFor(state, projectId, viewId).nudge();
        }
    }

    closeProject(projectId: string): void {
        const state = this.states.get(projectId);
        if (!state) {
            return;
        }
        for (const watcher of state.watchers) {
            watcher.close();
        }
        for (const settle of state.settles.values()) {
            settle.stop();
        }
        this.states.delete(projectId);
    }

    closeAll(): void {
        for (const projectId of [...this.states.keys()]) {
            this.closeProject(projectId);
        }
    }

    /* Under the project's lock as well, which a save that shares or unshares the view moves its file under. */
    protected lockedInPlace<T>(projectId: string, work: (place: () => Promise<ProjectPlace>) => Promise<T>): Promise<T> {
        return this.writes.run(() => this.projects.viewFileWork(projectId, work));
    }

    /* The place of a view of this kind, refused under this kind's codes when the project or the view is not there. */
    protected async viewPlace(placeOf: () => Promise<ProjectPlace>, projectId: string, viewId: string): Promise<ProjectPlace> {
        let place: ProjectPlace;
        try {
            place = await placeOf();
        } catch (e) {
            if (e instanceof ProjectError && (e.code === 'project-not-found' || e.code === 'project-missing')) {
                throw this.kind.projectNotFound(e.message);
            }
            throw e;
        }
        if (!this.holds(place, viewId)) {
            throw this.kind.notFound(`${viewId} is not a ${this.kind.noun} of project ${projectId}`);
        }
        return place;
    }

    /* The refusal for a file that is there and holds no document of this kind this version reads. */
    protected unreadable(outcome: Exclude<JsonDocumentRead<TDocument>, { kind: 'ok' | 'missing' }>): Error {
        if (outcome.kind === 'too-new') {
            return this.kind.invalid(tooNewMessage(this.kind.noun, outcome.version, this.kind.version));
        }
        return this.kind.invalid(outcome.kind === 'invalid' ? outcome.message : `The ${this.kind.noun} on disk could not be read`);
    }

    protected pathIn(place: ProjectPlace, viewId: string): string {
        return viewFilePathOf(place.documentPath, this.kind.noun, viewId, place.shared);
    }

    private holds(place: ProjectPlace, viewId: string): boolean {
        return place.views.some((view) => view.id === viewId && this.kind.isView(view));
    }

    /* A view that is open here saves against this rev from now on, and its watcher stays quiet. */
    protected noteWritten(projectId: string, viewId: string, rev: number, text: string): void {
        const open = this.states.get(projectId)?.open;
        if (open?.has(viewId)) {
            open.set(viewId, { rev, lastText: text });
        }
    }

    protected emit(event: SessionEvent, except: string | null = null): void {
        for (const clientId of this.sinks.clientIds()) {
            if (clientId !== except) {
                this.sinks.to(clientId, event);
            }
        }
    }

    /*
     * The state of one open project's files, with the directory made and the watcher running. The
     * project has to be open and the view has to be one of this kind; the client flushes its project
     * save before it opens a view it has just created.
     */
    private async stateOf(projectId: string, viewId: string): Promise<OpenProjectFiles> {
        let path: string;
        try {
            path = this.projects.documentPathOf(projectId);
        } catch {
            throw this.kind.projectNotFound(`Project ${projectId} is not open`);
        }
        if (!this.kind.isViewOf(this.projects, projectId, viewId)) {
            throw this.kind.notFound(`${viewId} is not a ${this.kind.noun} of project ${projectId}`);
        }
        const known = this.states.get(projectId);
        if (known) {
            return known;
        }
        const state: OpenProjectFiles = {
            dir: this.kind.dirOf(path),
            privateDir: this.kind.privateDirOf(path),
            watchers: [],
            settles: new Map(),
            open: new Map(),
            holders: new Map()
        };
        this.states.set(projectId, state);
        await this.makeFolders(state);
        this.startWatching(projectId, state);
        return state;
    }

    private async makeFolders(state: OpenProjectFiles): Promise<void> {
        await mkdir(state.dir, { recursive: true });
        await mkdir(state.privateDir, { recursive: true });
    }

    /* The burst of one view file; a view keeps the same one for as long as the project is open. */
    private settleFor(state: OpenProjectFiles, projectId: string, viewId: string): Settled {
        const known = state.settles.get(viewId);
        if (known) {
            return known;
        }
        // Under the lock, so a save never reads the file between someone else's write and this reload.
        const settle = settled(this.seams, WATCH_SETTLE_MS, () =>
            this.writes
                .run(() => this.reload(projectId, state, viewId))
                .catch((e: unknown) => {
                    console.warn(`An outside edit to the ${this.kind.noun} ${viewId} could not be taken in:`, errorText(e));
                })
        );
        state.settles.set(viewId, settle);
        return settle;
    }

    /* One watcher per directory: a pull lands in the shared one, a person's own editor in either. */
    private startWatching(projectId: string, state: OpenProjectFiles): void {
        state.watchers = watchDirectories(this.seams, [state.dir, state.privateDir], (filename) => {
            // A platform that reports no name could have touched any file of this project.
            const touched = filename ? [viewIdOfFile(basename(filename))] : [...state.open.keys()];
            for (const viewId of touched) {
                if (viewId && state.open.has(viewId)) {
                    this.settleFor(state, projectId, viewId).nudge();
                }
            }
        });
    }

    private async reload(projectId: string, state: OpenProjectFiles, viewId: string): Promise<void> {
        if (this.states.get(projectId) !== state) {
            return;
        }
        const current = state.open.get(viewId);
        if (!current) {
            return;
        }
        const outcome = await this.kind.read(this.pathOf(projectId, viewId), { setAside: false });
        if (outcome.kind === 'invalid' || outcome.kind === 'too-new') {
            const why = outcome.kind === 'invalid' ? outcome.message : tooNewMessage(this.kind.noun, outcome.version, this.kind.version);
            console.warn(`An outside edit to the ${this.kind.noun} ${viewId} was ignored: ${why}`);
            return;
        }
        if (outcome.kind !== 'ok') {
            // Gone or half-written, and left where it is: a checkout caught halfway is whole on the
            // next event. A deleted file leaves what is on screen as it is: only the project file
            // says the view exists, and the next save writes it back.
            return;
        }
        if (outcome.text === current.lastText) {
            return;
        }
        this.takeOutsideEdit(projectId, state, viewId, outcome.document, outcome.text);
    }

    private takeOutsideEdit(projectId: string, state: OpenProjectFiles, viewId: string, document: TDocument, text: string): void {
        state.open.set(viewId, { rev: document.rev, lastText: text });
        this.emit(this.kind.changed(projectId, viewId, document));
    }
}
