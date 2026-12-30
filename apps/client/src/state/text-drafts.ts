import type { FsReadResult, FsWriteResult } from '@ruimte/contracts';
import i18next from 'i18next';
import { create } from 'zustand';
import { collapseBlankLines } from '@/state/blank-lines';
import { dropKeptDraft, forgetKeptDrafts, keepDraft, keptDraftsOf } from '@/state/kept-drafts';
import { dropEndpoint, endpointKey, isOfEndpoint, splitKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { isConnectionError, TransportError, fireAndForget } from '@/transport-api/transport';

/* How long typing has to pause before the draft goes to disk. */
export const AUTOSAVE_DELAY_MS = 1000;

type DraftProblem =
    /* A save was refused because the file moved on disk since it was read. */
    | { kind: 'stale' }
    /* A read after `fs.changed` found the file moved while this draft was unsaved. */
    | { kind: 'changed' }
    | { kind: 'error'; message: string };

export interface TextDraft {
    /* What is on disk as far as this client knows, from the last read or the last write. */
    disk: string;
    mtime: number;
    /* What the editors hold; unsaved while it differs from `disk`. */
    text: string;
    saving: boolean;
    problem: DraftProblem | null;
    /* What the file holds now when it moved under unsaved text; `disk` stays the version the text started from, which is the base of the three-way merge. */
    incoming?: DiskText;

    /* The storage had no room for this text, so it is gone with the window until a later try fits or the file is saved. */
    unkept?: boolean;
}

/* Why a draft is written: a person's save, the pause after typing, the editor losing focus, or a workspace edit of a server. */
export type DraftSaveReason = 'manual' | 'afterDelay' | 'focusOut' | 'edit';

type SaveParticipant = (reason: DraftSaveReason) => Promise<void>;

export interface DiskText {
    text: string;
    mtime: number;
}

export interface DraftLink {
    read(path: string): Promise<FsReadResult>;
    write(path: string, text: string, expectedMtime: number): Promise<FsWriteResult>;
    /* Settles once the project is open on the machine again after the link came back. */
    projectOpen(): Promise<void>;
}

export function isUnsavedDraft(draft: TextDraft | undefined): boolean {
    return draft !== undefined && draft.text !== draft.disk;
}

/* A problem only a person can answer: saving waits for Reload, Overwrite or the last answer of a review. */
function waitsForPerson(draft: TextDraft): boolean {
    return draft.problem?.kind === 'stale' || draft.problem?.kind === 'changed';
}

export interface UnsavedFiles {
    endpointId: string;
    paths: string[];
}

function byMachine(keys: readonly string[]): UnsavedFiles[] {
    const files = new Map<string, string[]>();

    for (const key of keys) {
        const { endpointId, id } = splitKey(key);
        files.set(endpointId, [...(files.get(endpointId) ?? []), id]);
    }

    return [...files].map(([endpointId, paths]) => ({ endpointId, paths }));
}

interface DraftsStore {
    /* Per machine and absolute path (`state/keys.ts`), so every surface on one file shares one draft. */
    rows: Record<string, TextDraft>;
}

export const useTextDrafts = create<DraftsStore>(() => ({ rows: {} }));

interface Pending {
    timer: ReturnType<typeof setTimeout> | null;
    saving: Promise<boolean> | null;
    /* The unsaved text was staged, so no save that runs by itself may write it, one that was already out included. */
    staged: boolean;
    /* A read that came in while a save was out, weighed once the save settles. */
    heldRead: DiskText | null;
    /* The surfaces drawing this file right now; a clean draft goes with the last of them. */
    holders: number;
    /* The project the unsaved text was made in, which is the one that brings it back. */
    projectId: string | null;
    /* The text this window put in storage, or found there; null while storage holds nothing of it. */
    kept: string | null;
}

function messageOf(error: unknown): string {
    if (isConnectionError(error)) {
        return i18next.t('panels:file.draft.notConnected');
    }
    return error instanceof TransportError ? error.message : i18next.t('panels:file.draft.saveFailed');
}

/*
 * One draft per file however many surfaces show it, so two editors on one file never save over each
 * other. A draft saves a moment after typing stops, never while a save of it is still out. A file that
 * moved under unsaved text, found by a refused write or by a read, stops saving until a person decides.
 * Text that does not reach the disk, or has not yet when the page goes, is kept in storage until it does.
 */
export class TextDrafts {
    private linkFor: (endpointId: string) => DraftLink | null;
    private readonly pending = new Map<string, Pending>();
    private readonly preparers = new Map<string, Set<() => void>>();
    private readonly participants = new Map<string, Set<SaveParticipant>>();
    private readonly writeListeners = new Set<(endpointId: string, path: string, disk: DiskText) => void>();

    constructor(linkFor: (endpointId: string) => DraftLink | null = () => null) {
        this.linkFor = linkFor;
    }

    provideLinks(linkFor: (endpointId: string) => DraftLink | null): void {
        this.linkFor = linkFor;
    }

    draft(endpointId: string, path: string): TextDraft | undefined {
        return useTextDrafts.getState().rows[endpointKey(endpointId, path)];
    }

    isUnsaved(endpointId: string, path: string): boolean {
        return isUnsavedDraft(this.draft(endpointId, path));
    }

    /* Hears what every save left on disk, which a read afterwards cannot tell from what somebody else wrote since. */
    onWritten(listener: (endpointId: string, path: string, disk: DiskText) => void): () => void {
        this.writeListeners.add(listener);

        return () => {
            this.writeListeners.delete(listener);
        };
    }

    /* A surface drawing the file; the release lets a clean draft go once nothing draws it. */
    hold(endpointId: string, path: string): () => void {
        const key = endpointKey(endpointId, path);
        this.pendingOf(key).holders += 1;
        let released = false;
        return () => {
            if (released) {
                return;
            }
            released = true;
            this.pendingOf(key).holders -= 1;
            this.dropIfIdle(key);
        };
    }

    /* An editor opened on what the file read as. A draft that is already there stays and hears the read. */
    open(endpointId: string, path: string, disk: DiskText): void {
        const key = endpointKey(endpointId, path);
        if (useTextDrafts.getState().rows[key] === undefined) {
            this.put(key, { disk: disk.text, mtime: disk.mtime, text: disk.text, saving: false, problem: null });
            return;
        }
        this.received(endpointId, path, disk);
    }

    /* A read of the file came in, the first one or one after `fs.changed`. Nothing happens without a draft. */
    received(endpointId: string, path: string, disk: DiskText): void {
        const key = endpointKey(endpointId, path);
        if (useTextDrafts.getState().rows[key] === undefined) {
            return;
        }
        const pending = this.pendingOf(key);
        if (pending.saving !== null) {
            pending.heldRead = disk;
            return;
        }
        this.weigh(key, disk);
    }

    edit(endpointId: string, path: string, text: string): void {
        const key = endpointKey(endpointId, path);
        const draft = useTextDrafts.getState().rows[key];
        if (draft === undefined || draft.text === text) {
            return;
        }
        this.patch(key, { text });
        this.clearTimer(key);
        this.pendingOf(key).staged = false;
        if (text === draft.disk) {
            return;
        }
        this.noteProject(key);
        this.pendingOf(key).timer = setTimeout(() => {
            this.pendingOf(key).timer = null;
            const current = this.draft(endpointId, path);

            if (current !== undefined && waitsForPerson(current)) {
                this.keep(key);
            } else {
                void this.save(endpointId, path, 'afterDelay');
            }
        }, AUTOSAVE_DELAY_MS);
    }

    /* Sets the draft's text without a save ever being scheduled: an edit nobody typed waits until a person saves it. */
    stage(endpointId: string, path: string, disk: DiskText, text: string): void {
        const key = endpointKey(endpointId, path);
        const draft = useTextDrafts.getState().rows[key];

        if (draft === undefined) {
            this.put(key, { disk: disk.text, mtime: disk.mtime, text, saving: false, problem: null });
        } else {
            // A failed save is tried again by itself, which would write this edit along with it.
            this.patch(key, { text, problem: waitsForPerson(draft) ? draft.problem : null });
        }

        const unsaved = this.isUnsaved(endpointId, path);
        if (unsaved) {
            this.noteProject(key);
        }
        this.clearTimer(key);
        const pending = this.pending.get(key);
        if (pending !== undefined) {
            pending.staged = unsaved || pending.saving !== null;
        }
        this.dropIfIdle(key);
    }

    /*
     * Runs before every save of the file, so an editor can tidy its own text (it knows where its caret
     * is) and the tidy text is what gets written. A draft no editor holds is tidied here instead.
     */
    beforeSave(endpointId: string, path: string, prepare: () => void): () => void {
        const key = endpointKey(endpointId, path);
        const hooks = this.preparers.get(key) ?? new Set<() => void>();
        hooks.add(prepare);
        this.preparers.set(key, hooks);
        return () => {
            hooks.delete(prepare);
            if (hooks.size === 0) {
                this.preparers.delete(key);
            }
        };
    }

    private prepare(key: string): void {
        const hooks = this.preparers.get(key);
        if (hooks !== undefined) {
            hooks.forEach((prepare) => prepare());
            return;
        }
        const text = useTextDrafts.getState().rows[key]?.text;
        if (text !== undefined && collapseBlankLines(text) !== text) {
            this.patch(key, { text: collapseBlankLines(text) });
        }
    }

    /*
     * Lets a language server's edits into the text before it is written, which the participant of the first editor
     * of the file does. It resolves once they are in the editor, from where they reach the draft by `edit`.
     */
    participate(endpointId: string, path: string, participant: SaveParticipant): () => void {
        const key = endpointKey(endpointId, path);
        const set = this.participants.get(key) ?? new Set<SaveParticipant>();
        set.add(participant);
        this.participants.set(key, set);
        return () => {
            set.delete(participant);
            if (set.size === 0) {
                this.participants.delete(key);
            }
        };
    }

    /* Writes the draft now. True once nothing is left unsaved; false while a problem stands in the way. */
    save(endpointId: string, path: string, reason: DraftSaveReason = 'manual'): Promise<boolean> {
        const key = endpointKey(endpointId, path);
        const pending = this.pendingOf(key);
        const automatic = reason === 'afterDelay' || reason === 'focusOut';
        if (pending.saving !== null) {
            this.clearTimer(key);
            return pending.saving.then(() => (automatic && pending.staged ? !this.isUnsaved(endpointId, path) : this.save(endpointId, path, reason)));
        }
        if (automatic && pending.staged && this.isUnsaved(endpointId, path)) {
            return Promise.resolve(false);
        }
        pending.staged = false;
        const draft = useTextDrafts.getState().rows[key];
        if (draft === undefined || !isUnsavedDraft(draft) || waitsForPerson(draft)) {
            return Promise.resolve(this.settleWithoutWrite(key));
        }
        // Past a microtask, so `saving` is set before the write can settle and clear it; what was typed while it was out goes right after.
        const saving = Promise.resolve()
            .then(() => (reason === 'edit' ? undefined : fireAndForget('firstParticipant', this.firstParticipant(key)?.(reason))))
            .then(() => this.writeDraft(endpointId, path))
            .then((written) => {
                if (!written || !this.isUnsaved(endpointId, path)) {
                    return written;
                }
                return pending.staged ? false : this.save(endpointId, path, 'afterDelay');
            })
            .finally(() => {
                // `write` clears it; a tidy that brought the text back to disk writes nothing, and a stale one would chain every later save forever.
                if (pending.saving === saving) {
                    pending.saving = null;
                }
            });
        pending.saving = saving;
        return saving;
    }

    /* Only the first participant runs, since two editors on one file would apply a server's edits twice. */
    private firstParticipant(key: string): SaveParticipant | undefined {
        return this.participants.get(key)?.values().next().value;
    }

    /* A draft with nothing to write, or one that waits for a person, still gets its text tidied. */
    private settleWithoutWrite(key: string): boolean {
        const before = useTextDrafts.getState().rows[key];
        if (isUnsavedDraft(before)) {
            this.prepare(key);
        }
        this.clearTimer(key);
        const draft = useTextDrafts.getState().rows[key];
        if (draft !== undefined && isUnsavedDraft(draft)) {
            return false;
        }
        if (draft?.problem?.kind === 'error') {
            this.patch(key, { problem: null });
        }
        return true;
    }

    private writeDraft(endpointId: string, path: string): Promise<boolean> {
        const key = endpointKey(endpointId, path);
        if (this.pendingOf(key).staged) {
            return Promise.resolve(false);
        }
        if (isUnsavedDraft(useTextDrafts.getState().rows[key])) {
            this.prepare(key);
        }
        this.clearTimer(key);
        const draft = useTextDrafts.getState().rows[key];
        if (draft === undefined || !isUnsavedDraft(draft) || waitsForPerson(draft)) {
            return Promise.resolve(this.settleWithoutWrite(key));
        }
        return this.write(endpointId, path, draft.text, draft.mtime);
    }

    /*
     * The last block of a review is answered: the text is what the person ended up with, and it now stands
     * over the incoming version, so the save that follows is an ordinary one. False when nothing is incoming.
     */
    resolveIncoming(endpointId: string, path: string, merged: string): Promise<boolean> {
        const key = endpointKey(endpointId, path);
        const draft = useTextDrafts.getState().rows[key];
        if (draft?.incoming === undefined) {
            return Promise.resolve(false);
        }
        this.clearTimer(key);
        this.patch(key, { disk: draft.incoming.text, mtime: draft.incoming.mtime, text: merged, problem: null, incoming: undefined });
        return this.save(endpointId, path);
    }

    async reload(endpointId: string, path: string): Promise<void> {
        const key = endpointKey(endpointId, path);
        const disk = await this.readText(endpointId, path);
        if (disk === null || useTextDrafts.getState().rows[key] === undefined) {
            return;
        }
        this.clearTimer(key);
        this.patch(key, { disk: disk.text, mtime: disk.mtime, text: disk.text, problem: null, incoming: undefined });
    }

    /* Writes the draft over whatever is on disk now, at the mtime it has now. */
    async overwrite(endpointId: string, path: string): Promise<boolean> {
        const key = endpointKey(endpointId, path);
        const disk = await this.readText(endpointId, path);
        if (disk === null || useTextDrafts.getState().rows[key] === undefined) {
            return false;
        }
        this.patch(key, { disk: disk.text, mtime: disk.mtime, problem: null, incoming: undefined });
        return this.save(endpointId, path);
    }

    /* What a person does when closing without saving: the draft is gone, the file stays as it is on disk. */
    discard(endpointId: string, path: string): void {
        const key = endpointKey(endpointId, path);
        const draft = useTextDrafts.getState().rows[key];
        if (draft === undefined) {
            return;
        }
        this.clearTimer(key);
        // The file moved on meanwhile, and another surface may go on showing it.
        const { text, mtime } = draft.incoming ?? { text: draft.disk, mtime: draft.mtime };
        this.patch(key, { disk: text, mtime, text, problem: null, incoming: undefined });
        this.dropIfIdle(key);
    }

    /* The project opened: what an earlier page left unsaved in it is a draft again, and a save of it is tried. */
    restore(endpointId: string, projectId: string): void {
        for (const key of this.bringBack(endpointId, projectId)) {
            void this.save(endpointId, splitKey(key).id, 'afterDelay');
        }

        this.retry(endpointId);
    }

    /* Makes drafts of the text an earlier page left unsaved in the project, and answers the ones that may save by themselves. */
    bringBack(endpointId: string, projectId: string): string[] {
        const saves: string[] = [];

        for (const [key, { disk, mtime, text, staged }] of keptDraftsOf(endpointId, projectId)) {
            const current = useTextDrafts.getState().rows[key];

            if (isUnsavedDraft(current)) {
                continue;
            }

            this.put(key, { disk, mtime, text, saving: false, problem: null });
            Object.assign(this.pendingOf(key), { projectId, kept: text, staged });

            if (current !== undefined) {
                this.weigh(key, { text: current.disk, mtime: current.mtime });
            }

            if (!staged) {
                saves.push(key);
            }
        }

        return saves;
    }

    /* The machine is back: every save that failed is tried again. One that waits for a person keeps waiting. */
    retry(endpointId: string): void {
        for (const [key, draft] of Object.entries(useTextDrafts.getState().rows)) {
            if (isOfEndpoint(key, endpointId) && draft.problem?.kind === 'error') {
                void this.save(endpointId, splitKey(key).id, 'afterDelay');
            }
        }
    }

    /* The page may be on its way out. */
    keepUnsaved(): void {
        Object.keys(useTextDrafts.getState().rows).forEach((key) => this.keep(key));
    }

    /* Keeps every unsaved text, and says which files are left whose text is only in this window, of one project (`endpointKey`) when given. */
    unkept(project?: string): UnsavedFiles[] {
        this.keepUnsaved();

        const { rows } = useTextDrafts.getState();
        const keys = Object.keys(rows).filter((key) => isUnsavedDraft(rows[key]) && rows[key]?.unkept === true);

        return byMachine(project === undefined ? keys : keys.filter((key) => this.isOf(key, project)));
    }

    private isOf(key: string, project: string): boolean {
        const { endpointId, id } = splitKey(project);

        return isOfEndpoint(key, endpointId) && this.pending.get(key)?.projectId === id;
    }

    /* The files with text made in a project that never reached the disk, also what an earlier page of it kept. */
    unsavedIn(endpointId: string, projectId: string): string[] {
        const { rows } = useTextDrafts.getState();
        const here = [...this.pending].filter(
            ([key, pending]) => isOfEndpoint(key, endpointId) && pending.projectId === projectId && isUnsavedDraft(rows[key])
        );

        return here.map(([key]) => splitKey(key).id);
    }

    /* The machine was forgotten, and what was typed in its files with it. */
    forget(endpointId: string): void {
        for (const key of [...this.pending.keys()].filter((key) => isOfEndpoint(key, endpointId))) {
            this.clearTimer(key);
            this.pending.delete(key);
        }

        useTextDrafts.setState((state) => ({ rows: dropEndpoint(state.rows, endpointId) }));
        forgetKeptDrafts(endpointId);
    }

    /* The project was deleted, and nothing opens it again to bring its text back. */
    forgetProject(endpointId: string, projectId: string): void {
        for (const [key, pending] of [...this.pending]) {
            if (isOfEndpoint(key, endpointId) && pending.projectId === projectId) {
                this.discard(endpointId, splitKey(key).id);
            }
        }

        keptDraftsOf(endpointId, projectId).forEach(([key, { text }]) => dropKeptDraft(key, text));
    }

    private noteProject(key: string): void {
        this.pendingOf(key).projectId = useProject.getState().current?.projectId ?? null;
    }

    private keep(key: string): void {
        const draft = useTextDrafts.getState().rows[key];

        if (draft === undefined || !isUnsavedDraft(draft)) {
            return;
        }

        const pending = this.pendingOf(key);

        if (pending.projectId === null) {
            return;
        }

        const { disk, mtime, text } = draft;
        const staged = pending.staged || (pending.timer === null && pending.saving === null && draft.problem === null);

        const kept = keepDraft(key, { projectId: pending.projectId, disk, mtime, text, staged });

        if (kept) {
            pending.kept = text;
        }

        if (kept === (draft.unkept === true)) {
            this.patch(key, { unkept: !kept });
        }
    }

    private async write(endpointId: string, path: string, text: string, expectedMtime: number): Promise<boolean> {
        const key = endpointKey(endpointId, path);
        this.patch(key, { saving: true });
        let saved = false;
        let problem: DraftProblem | null = null;
        let written: number | null = null;
        const link = this.linkFor(endpointId);
        if (link === null) {
            problem = { kind: 'error', message: i18next.t('panels:file.draft.notConnected') };
        } else {
            try {
                written = (await this.writeOnce(link, path, text, expectedMtime)).mtime;
                saved = true;
            } catch (error: unknown) {
                problem = error instanceof TransportError && error.code === 'stale' ? { kind: 'stale' } : { kind: 'error', message: messageOf(error) };
            }
        }
        if (written !== null) {
            for (const listener of this.writeListeners) {
                listener(endpointId, path, { text, mtime: written });
            }
        }
        const pending = this.pendingOf(key);
        pending.saving = null;
        if (pending.staged && problem?.kind === 'error') {
            // A failed save is tried again by itself, which would write the staged text along with it.
            problem = null;
        }
        if (useTextDrafts.getState().rows[key] === undefined) {
            return saved;
        }
        this.patch(key, written === null ? { saving: false, problem } : { saving: false, problem: null, disk: text, mtime: written, incoming: undefined });
        const held = pending.heldRead;
        pending.heldRead = null;
        // A read taken before the write landed says nothing new; one taken after it may be our own write coming back.
        if (held !== null && held.mtime !== expectedMtime) {
            this.weigh(key, held);
        }
        if (written === null) {
            this.keep(key);
        }
        this.dropIfIdle(key);
        if (problem?.kind === 'stale') {
            await this.captureIncoming(endpointId, path);
            // The other side may turn out to be this very text, when an earlier save landed without its answer.
            this.dropIfIdle(key);
        }
        return saved;
    }

    /* A refused save says the file moved, not to what: the read that follows is the other side of the review. */
    private async captureIncoming(endpointId: string, path: string): Promise<void> {
        const link = this.linkFor(endpointId);
        if (link === null) {
            return;
        }
        try {
            const read = await link.read(path);
            if (read.kind === 'text') {
                this.weigh(endpointKey(endpointId, path), { text: read.text, mtime: read.mtime });
            }
        } catch {
            // The file stays a choice between Reload and Overwrite.
        }
    }

    /* The project hold is per socket and comes back with the client's resume, so a refusal right after a reconnect gets one more try. */
    private async writeOnce(link: DraftLink, path: string, text: string, expectedMtime: number): Promise<FsWriteResult> {
        try {
            return await link.write(path, text, expectedMtime);
        } catch (error: unknown) {
            if (!(error instanceof TransportError) || error.code !== 'outside-project') {
                throw error;
            }
            await link.projectOpen();
            return link.write(path, text, expectedMtime);
        }
    }

    /* A fresh read for Reload and Overwrite. A file that stopped being text, or went, is a problem on the draft. */
    private async readText(endpointId: string, path: string): Promise<DiskText | null> {
        const key = endpointKey(endpointId, path);
        const link = this.linkFor(endpointId);
        try {
            if (link === null) {
                throw new TransportError('not-connected', i18next.t('panels:file.draft.notConnected'));
            }
            const read = await link.read(path);
            if (read.kind !== 'text') {
                throw new TransportError('not-text', i18next.t('panels:file.draft.notText'));
            }
            return { text: read.text, mtime: read.mtime };
        } catch (error: unknown) {
            if (useTextDrafts.getState().rows[key] !== undefined) {
                this.patch(key, { problem: { kind: 'error', message: messageOf(error) } });
            }
            return null;
        }
    }

    /* How a read compares with the draft. Our own write coming back carries the mtime the draft already has. */
    private weigh(key: string, disk: DiskText): void {
        const draft = useTextDrafts.getState().rows[key];
        if (draft === undefined || disk.mtime === draft.mtime) {
            return;
        }
        // Disk caught up with the draft, or the file went back to where the draft started: nothing to decide either way.
        if (disk.text === draft.text || disk.text === draft.disk) {
            if (disk.text === draft.text) {
                this.clearTimer(key);
            }
            const settled = disk.text === draft.text || waitsForPerson(draft);
            this.patch(key, { disk: disk.text, mtime: disk.mtime, ...(settled ? { problem: null, incoming: undefined } : {}) });
            return;
        }
        if (!isUnsavedDraft(draft)) {
            this.patch(key, { disk: disk.text, mtime: disk.mtime, text: disk.text, problem: null, incoming: undefined });
            return;
        }
        this.clearTimer(key);
        this.patch(key, { incoming: { text: disk.text, mtime: disk.mtime }, ...(draft.problem?.kind === 'stale' ? {} : { problem: { kind: 'changed' } }) });
        this.keep(key);
    }

    private put(key: string, draft: TextDraft): void {
        useTextDrafts.setState((state) => ({ rows: { ...state.rows, [key]: draft } }));
    }

    private patch(key: string, patch: Partial<TextDraft>): void {
        useTextDrafts.setState((state) => {
            const draft = state.rows[key];

            if (draft === undefined) {
                return state;
            }

            const next = { ...draft, ...patch };

            if (!isUnsavedDraft(next)) {
                delete next.unkept;
            }

            return { rows: { ...state.rows, [key]: next } };
        });

        const pending = this.pending.get(key);

        if (pending !== undefined && pending.kept !== null && !isUnsavedDraft(useTextDrafts.getState().rows[key])) {
            dropKeptDraft(key, pending.kept);
            pending.kept = null;
        }
    }

    private pendingOf(key: string): Pending {
        let pending = this.pending.get(key);
        if (pending === undefined) {
            pending = { timer: null, saving: null, staged: false, heldRead: null, holders: 0, projectId: null, kept: null };
            this.pending.set(key, pending);
        }
        return pending;
    }

    private clearTimer(key: string): void {
        const pending = this.pending.get(key);
        if (pending?.timer != null) {
            clearTimeout(pending.timer);
            pending.timer = null;
        }
    }

    /* An unsaved draft outlives every surface, so zooming a node out or switching a tab loses nothing. */
    private dropIfIdle(key: string): void {
        const pending = this.pending.get(key);
        const draft = useTextDrafts.getState().rows[key];
        if (pending === undefined || pending.holders > 0 || pending.saving !== null || isUnsavedDraft(draft) || draft?.problem != null) {
            return;
        }
        this.pending.delete(key);
        useTextDrafts.setState((state) => {
            const { [key]: _gone, ...rows } = state.rows;
            return { rows };
        });
    }
}

/* Reaches no machine until `workspace/draft-link.ts` hands it the links of the live ones. */
export const textDrafts = new TextDrafts();

export function useTextDraft(endpointId: string, path: string | null): TextDraft | undefined {
    return useTextDrafts((state) => (path === null ? undefined : state.rows[endpointKey(endpointId, path)]));
}

export function useUnsaved(endpointId: string, path: string | null): boolean {
    return useTextDrafts((state) => path !== null && isUnsavedDraft(state.rows[endpointKey(endpointId, path)]));
}
