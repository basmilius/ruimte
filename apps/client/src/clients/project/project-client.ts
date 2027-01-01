import { messageOf } from '@adecore/ui';
import {
    PROJECT_VERSION,
    type ProjectContent,
    type ProjectDocument,
    type ProjectAccounts,
    type ProjectFlags,
    type ProjectIconChoice,
    type ProjectLocal,
    type ProjectSetViewImagePayload,
    type ProjectSetViewImageResult,
    type ProjectSummary,
    type ProjectView
} from '@ruimte/contracts';
import i18next from 'i18next';
import type { StoreApi } from 'zustand';
import type { LooseStrip } from '@/layout/legacy-files-cell';
import { openableViewIds } from '@/layout/split';
import type { CanvasPatch } from '@/state/canvas-model';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { endpointKey } from '@/state/keys';
import { forgetProjectPanels } from '@/state/panel-memory';
import { stripOf } from '@/state/panel-state';
import { DROPS_NOTHING, type LeaveAnswer } from '@/state/project';
import { same } from '@/state/same';
import { browserStorage, type KeyValueStorage } from '@/state/stored-json';
import { useToasts } from '@/state/toasts';
import { auxWindowId } from '@/state/window-target';
import { openingStep } from '@/telemetry/workspace-load';
import { fireAndForget, orNull } from '@/transport-api/transport';
import { forgetClosedProject, rememberClosedProject } from '../../state/closed-projects';
import { isConnectionError, TransportError, type Transport, type TransportStatus } from '../../transport-api/transport';
import { localIdOf, overlayLocal, readClientLocal, withoutClientBrowserState, writeClientLocal } from './client-local';
import { goneAuxWithDeletions, readDeletedViews, writeDeletedViews } from './deleted-views';
import { restoreDesignFolders } from './design-folder-refusal';
import { projectIconAppearance } from './icon-appearance';
import { rememberProject } from './last-project';
import { addedApart, mergedSharing, mergeProject, withNewerKeysOf, type ProjectMerge } from './merge';
import type { PanelsPort } from './panels-port';
import { dropProjectDraft, goneAuxDraftKeys, projectDraftKey, readProjectDraft, writeProjectDraft, type ProjectDraft } from './project-draft';
import { withoutSessionLayout } from './session-local';

type SaveOutcome = 'saved' | 'offline' | 'failed';

/* Since the newest edit that has not landed: how long the link was down meanwhile, and how many saves met a rev-conflict. */
interface SaveWait {
    since: number;
    offlineMs: number;
    offlineSince: number | null;
    conflicts: number;
}

interface SentSave {
    content: ProjectContent;
    shared: string[];
}

/* An edit that lands later than this is logged with what held it up, so a report of slow saving comes with its cause. */
const SLOW_SAVE_MS = 1000;

/* What saving a change that must land whole came to; anything but `saved` left the screen without it. */
export type WholeSaveOutcome =
    | { status: 'saved' }
    /* Another writer moved the file first. Nothing of the change was written; it was taken back and their change taken in. */
    | { status: 'conflict' }
    /* The link is down, so nothing went out. */
    | { status: 'offline' }
    /* It went out and the answer was lost. Once the link is back the file says whether it landed, and it is taken back if not. */
    | { status: 'unknown' }
    /* The machine refused the document. */
    | { status: 'refused'; code: string; message: string };

/* Why a change that must land whole cannot be saved now. */
export type WholeSaveBlock = 'closed' | 'offline' | 'conflict' | 'unsaved';

/* A change made on screen that is saved as one, or not at all. */
export interface WholeChange {
    /* Whether a document read from the file holds the change. */
    landed(document: ProjectDocument): boolean;
    /* Takes the change back on screen; false when what it touched changed since. */
    undo(): boolean;
}

/* The slice of a canvas editor the client reads; the real store has more. */
interface CanvasSlice {
    nodes: Record<string, unknown>;
    texts: Record<string, unknown>;
    lines?: Record<string, unknown>;
    edges: unknown[];
    order: string[];
    camera: { x: number; y: number; zoom: number };
    bodyFocusId: string | null;
    loading: boolean;
    merging: boolean;
}

/*
 * Every canvas on screen, not the one that has the focus. With a grid of cells a save has to follow
 * an edit in any of them. The registry names the view an edit happened in, which the client does not
 * need to know, because what it saves is the whole document either way.
 */
interface CanvasesAccess {
    subscribe(listener: (viewId: string, state: CanvasSlice, previous: CanvasSlice) => void): () => void;
}

/* The slice of the document store the client reads and writes; the real store has more. */
interface DocumentAccess {
    getState(): {
        views: ProjectView[];
        shared: string[];
        flags: ProjectFlags;
        trashed: ReadonlyArray<{ view: ProjectView }>;
        takeAccounts(accounts: ProjectAccounts): void;
        activeViewId: string | null;
        layout: unknown;
        edits: number;
        loading: boolean;
        load(document: ProjectDocument | null, local: ProjectLocal | null, loose?: LooseStrip): void;
        reload(document: ProjectDocument, local: ProjectLocal | null): void;
        applyMerge(views: ProjectView[], canvases: Record<string, CanvasPatch>, shared: string[], flags: ProjectFlags): void;
        heldNodeIds(): Set<string>;
        exportViews(): ProjectView[];
        fileViews(): ProjectView[];
        deleteView(id: string): void;
        purgeTrash(): void;
        moveNodeToView(nodeId: string, viewId: string): void;
        openAsView(nodeId: string): string | null;
        putOnCanvas(viewId: string, canvasViewId: string): boolean;
        setShared(id: string, shared: boolean): void;
        exportLocal(): Pick<ProjectLocal, 'activeViewId' | 'views' | 'layout' | 'emptyLayout'>;
    };
    subscribe: StoreApi<DocumentAccess extends { getState(): infer S } ? S : never>['subscribe'];
}

export interface ProjectSink {
    /* What this endpoint lists; the store folds it into the union with the other machines'. */
    setProjects(projects: ProjectSummary[]): void;
    /* One row of this endpoint's list, without touching what the other machines listed. */
    patchProject(summary: ProjectSummary): void;
    setCurrent(current: ProjectSummary | null, rev: number): void;
    setRev(rev: number): void;
    setChosenIcon(chosenIcon: ProjectIconChoice | null): void;
    /* Replaces what is shown for the current project without touching the save state. */
    setSummary(summary: ProjectSummary): void;
    setDirty(dirty: boolean): void;
    setConflict(conflict: ProjectDocument | null): void;
    setError(error: string | null): void;
    setSwitching(switching: boolean): void;
    getState(): {
        current: ProjectSummary | null;
        rev: number;
        chosenIcon: ProjectIconChoice | null;
        dirty: boolean;
        conflict: ProjectDocument | null;
    };
}

/* The slice of a drawing editor the client watches. Its camera is local state like the canvas's. */
interface DrawingSlice {
    camera: { x: number; y: number; zoom: number };
    loading: boolean;
}

interface DrawingsAccess {
    subscribe(listener: (viewId: string, state: DrawingSlice, previous: DrawingSlice) => void): () => void;
}

interface ProjectClientOptions {
    saveDelayMs?: number;
    localDelayMs?: number;
    storage?: KeyValueStorage;
    /* An auxiliary window keeps its grid on this client only, so the machine's copy stays the one of the window that has the project. Null is that window. */
    aux?: string | null;
    /* Which daemon the client is talking to; what it remembers about a project is that daemon's. */
    endpointId?: () => string;
    drawings?: DrawingsAccess;
    /* A diagram keeps its camera in its own editor the way a drawing does. */
    diagrams?: DrawingsAccess;
    /* Runs before the project is left for another one, so the drawing on screen reaches its own file first. */
    beforeLeave?: () => Promise<void>;
    /* Runs in the tick the opened project reaches the stores, so the window shows it with nothing in between. A throw stops the open before the stores take it. */
    onLoad?: (summary: ProjectSummary) => void;
    forgetSessions?: (endpointId: string, views: readonly ProjectView[]) => void;
    /* The ids of the auxiliary windows of a project, by its `endpointKey`, that are open. Asked before the project opens, and only when one left a draft. */
    auxWindows?: (project: string) => Promise<readonly string[]>;
    /* Runs once the project is open on the daemon again after the link came back, so the drawings on screen can follow. */
    afterResume?: () => Promise<void>;
    /* The copy of this project's remote nodes on the machines they run on, which is let go of with the project. */
    remote?: { close(): Promise<void>; release(): void };
    /* What tells the client that the page goes; the global window when left out, and null listens to nothing. */
    window?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null;
    /* When a held `project.changed` is taken in; null takes every one in as it comes, which is what a test without a window gets. */
    nextFrame?: ((run: () => void) => () => void) | null;
}

/* The next frame, or a moment later in a window that is not drawing frames (hidden or minimized). */
function nextFrame(run: () => void): () => void {
    let done = false;
    const once = (): void => {
        if (!done) {
            done = true;
            window.cancelAnimationFrame(frame);
            window.clearTimeout(timer);
            run();
        }
    };
    const frame = window.requestAnimationFrame(once);
    const timer = window.setTimeout(once, 100);
    return () => {
        done = true;
        window.cancelAnimationFrame(frame);
        window.clearTimeout(timer);
    };
}

/* A document without what wraps it. The version and the rev are the daemon's, not the person's. */
function contentOf(document: ProjectDocument): ProjectContent {
    const { version: _version, rev: _rev, ...content } = document;
    return content;
}

/* A draft another window left, beside `current`; null when the two do not fit. */
function mergeDraft(draft: ProjectDraft, current: ProjectContent, held?: ReadonlySet<string>): Extract<ProjectMerge, { ok: true }> | null {
    // A field this version does not know cannot have changed in the draft, so `current` is right about it.
    const theirs = withNewerKeysOf(contentOf(draft.document), current);
    const base = contentOf(draft.base);
    const merge = mergeProject(base, current, theirs, held);

    // Where both have something the base does not know, the draft may hold the later version.
    return merge.ok && !addedApart(base, current, theirs) ? merge : null;
}

/* A draft of another window that cannot be read is no reason for this one not to open its project. */
function readDraftOrNull(storage: KeyValueStorage | null, key: string): ProjectDraft | null {
    try {
        return readProjectDraft(storage, key);
    } catch (e) {
        console.warn(`[project] the draft ${key} cannot be read`, e);

        return null;
    }
}

/* Whether two documents say the same, whatever a machine or a screen keeps beside what a save carries. */
function sameContent(left: ProjectContent, right: ProjectContent): boolean {
    return (
        left.name === right.name &&
        left.color === right.color &&
        same(left.icon, right.icon) &&
        same(left.views, right.views) &&
        same(left.flags ?? {}, right.flags ?? {})
    );
}

/*
 * Synchronizes one workspace with its project file. Shared edits debounce to the daemon, local view
 * state saves separately, and incoming revisions merge unless both sides changed the same field.
 */
export class ProjectClient {
    private readonly transport: Transport;
    private readonly documents: DocumentAccess;
    private readonly panels: PanelsPort;
    private readonly sink: ProjectSink;
    private readonly storage: KeyValueStorage | null;
    private readonly aux: string | null;
    private readonly endpointId: () => string;
    private readonly saveDelayMs: number;
    private readonly localDelayMs: number;
    private readonly beforeLeave: () => Promise<void>;
    private readonly onLoad: (summary: ProjectSummary) => void;
    private readonly forgetSessions: (endpointId: string, views: readonly ProjectView[]) => void;
    private readonly auxWindows: (project: string) => Promise<readonly string[]>;
    private readonly afterResume: () => Promise<void>;
    private readonly remote: NonNullable<ProjectClientOptions['remote']>;
    private readonly unsubscribe: Array<() => void> = [];
    private saveTimer: ReturnType<typeof setTimeout> | null = null;
    private localTimer: ReturnType<typeof setTimeout> | null = null;
    private saving: Promise<SaveOutcome> | null = null;
    private resuming: Promise<void> | null = null;
    /*
     * Its own project reached the stores. Until then the stores may still hold the project this client
     * replaces, and an edit there is not this client's to save on its machine.
     */
    private opened = false;
    /* What the daemon's file holds at the rev this client is on, which a merge measures against. */
    private base: ProjectContent | null = null;
    private baseRev = 0;
    private baseShared: string[] = [];
    private locallyDrafted = false;
    /* The stored text of each draft whose edits are on this screen, by its key: its own, and those of auxiliary windows that are gone. */
    private drafts = new Map<string, string>();
    /* The drafts of auxiliary windows being taken over, which the next round waits for. */
    private taking: Promise<void> = Promise.resolve();
    /* Views that left the trash for good but may still be in the file, until a save without them lands. */
    private purging = new Set<string>();
    private readonly nextFrame: ((run: () => void) => () => void) | null;
    /*
     * The newest document that came in, held until the next frame. An agent adding nodes in a loop
     * writes once per node, and every event is the whole project, so the newest one says everything
     * the ones before it did and the canvas merges and draws once for all of them.
     */
    private heldChange: { projectId: string; document: ProjectDocument } | null = null;
    /* A change saved whole whose answer was lost: the file says whether it stays, once it can be asked. */
    private unverified: WholeChange | null = null;
    /* What an ordinary save sent whose answer ran out of time, until the file showed what became of it. */
    private lostSave: SentSave | null = null;
    private cancelHeld: (() => void) | null = null;
    private saveWait: SaveWait | null = null;

    constructor(
        transport: Transport,
        canvases: CanvasesAccess,
        documents: DocumentAccess,
        panels: PanelsPort,
        sink: ProjectSink,
        options: ProjectClientOptions = {}
    ) {
        this.transport = transport;
        this.documents = documents;
        this.panels = panels;
        this.sink = sink;
        this.storage = options.storage ?? browserStorage();
        this.aux = options.aux === undefined ? auxWindowId() : options.aux;
        this.endpointId = options.endpointId ?? (() => LOCAL_ENDPOINT_ID);
        this.saveDelayMs = options.saveDelayMs ?? 400;
        this.localDelayMs = options.localDelayMs ?? 1000;
        this.beforeLeave = options.beforeLeave ?? (() => Promise.resolve());
        this.onLoad = options.onLoad ?? ((): void => undefined);
        this.forgetSessions = options.forgetSessions ?? ((): void => undefined);
        this.auxWindows = options.auxWindows ?? (() => Promise.resolve([]));
        this.afterResume = options.afterResume ?? (() => Promise.resolve());
        this.remote = options.remote ?? { close: () => Promise.resolve(), release: (): void => undefined };
        this.nextFrame = options.nextFrame === undefined ? (typeof window === 'undefined' ? null : nextFrame) : options.nextFrame;
        this.unsubscribe.push(
            transport.on('project.changed', ({ projectId, document }) => this.holdChange(projectId, document)),
            transport.on('project.summary', ({ summary }) => this.applySummary(summary)),
            transport.subscribeStatus((status) => this.onStatus(status)),
            canvases.subscribe((_viewId, state, previous) => this.onCanvas(state, previous)),
            documents.subscribe((state, previous) => this.onDocument(state, previous)),
            panels.subscribe(() => this.scheduleLocal()),
            ...[options.drawings, options.diagrams].flatMap((editors) =>
                editors
                    ? [
                          editors.subscribe((_viewId, state, previous) => {
                              if (!state.loading && !previous.loading && state.camera !== previous.camera) {
                                  this.scheduleLocal();
                              }
                          })
                      ]
                    : []
            )
        );
        const host = options.window === undefined ? (typeof window === 'undefined' ? null : window) : options.window;
        if (host) {
            /* localStorage is synchronous, so a page on its way out still keeps where it stood. A view
               still waiting on its undo goes for good, and the save is on the wire before the page is
               gone; so is an edit still waiting on the save clock, as when a window closes right after it. */
            const onLeave = (): void => {
                this.flushLocal();
                if (!this.opened) {
                    return;
                }
                this.remote.release();
                this.takeBackUnverified();
                const trashed = this.documents.getState().trashed.length > 0;
                if (trashed) {
                    this.documents.getState().purgeTrash();
                }
                if (trashed || this.saveTimer !== null || this.sink.getState().dirty) {
                    void fireAndForget('flush', this.flush());
                }
            };
            host.addEventListener('pagehide', onLeave);
            this.unsubscribe.push(() => host.removeEventListener('pagehide', onLeave));
        }
    }

    async refreshList(): Promise<ProjectSummary[]> {
        const { projects } = await this.transport.request('project.list', {});
        this.sink.setProjects(projects);
        return projects;
    }

    async openProject(projectId: string): Promise<void> {
        await this.open({ projectId });
    }

    /* Creating is browse mode's business. Everywhere else a folder that is gone stays gone. */
    async openFolder(folder: string, createFolder = false): Promise<void> {
        await this.open({ folder, createFolder });
    }

    /*
     * Lets go of the project for another one. What is on screen is written first, and the daemon is told
     * the project is released rather than closed, since switching away does not put it under Recent.
     * The stores keep what they hold, for the next client to load over. `leaving` is what the person
     * answered about the edits of an open conflict, which cannot be written and otherwise keep the project here.
     */
    async leave(leaving: LeaveAnswer = DROPS_NOTHING): Promise<void> {
        this.takeHeldChange();
        this.takeBackUnverified();
        const current = this.opened ? this.sink.getState().current : null;
        if (current) {
            this.documents.getState().purgeTrash();
        }
        await this.beforeLeave();
        await this.flushOrDrop(leaving);

        // Another project took the window meanwhile. The stores are about that one now, and its opening released this one.
        if (current !== null && !this.opened) {
            return;
        }

        this.flushLocal();
        this.opened = false;
        // What is still drawn has no question left to answer.
        this.sink.setConflict(null);
        this.remote.release();
        if (current && this.transport.status === 'open' && !this.locallyDrafted) {
            await openingStep('release', () => fireAndForget('project.release', this.transport.request('project.release', { projectId: current.projectId })));
        }
    }

    /*
     * Puts this project away. What is on screen is written first, so the daemon counts and ends the
     * sessions of the document as it stands. Whether anything ends is the daemon's call: another
     * client with the same project open keeps it running. Closing is this client's either way, so
     * the row moves under Recent here even while the machine still has the project in use. `leaving`
     * is what it is for `leave`.
     */
    async closeProject(leaving: LeaveAnswer = DROPS_NOTHING): Promise<void> {
        this.takeHeldChange();
        this.takeBackUnverified();
        const current = this.sink.getState().current;
        if (this.opened) {
            this.documents.getState().purgeTrash();
        }
        await this.beforeLeave();
        await this.flushOrDrop(leaving);
        this.flushLocal();
        await this.remote.close();
        if (current) {
            this.forgetSessions(this.endpointId(), this.documents.getState().exportViews());
            if (this.transport.status === 'open' && !this.locallyDrafted) {
                await fireAndForget('project.close', this.transport.request('project.close', { projectId: current.projectId }));
            }
            rememberClosedProject(this.endpointId(), current.projectId, this.storage);
            this.sink.patchProject({ ...current, closedAt: Date.now() });
        }
        this.remember(null);
        this.opened = false;
        this.base = null;
        this.documents.getState().load(null, null);
        this.panels.load(undefined);
        this.sink.setCurrent(null, 0);

        // After the project left the screen, so a panel that is still up cannot put it back.
        if (current) {
            forgetProjectPanels(this.endpointId(), current.projectId);
        }
    }

    async rename(name: string, color?: string): Promise<void> {
        const current = this.sink.getState().current;
        if (!current) {
            return;
        }
        this.sink.setSummary({ ...current, name, color: color ?? current.color });
        this.markEdited();
        this.scheduleSave();
    }

    /* The color lives in the shared file beside the name, so a save carries it like a rename. */
    async setColor(color: string): Promise<void> {
        const current = this.sink.getState().current;
        if (!current || current.color === color) {
            return;
        }
        await this.rename(current.name, color);
    }

    /* A Lucide name goes into the shared file; null means "use what the folder declares". */
    async setChosenIcon(icon: ProjectIconChoice | null): Promise<void> {
        const current = this.sink.getState().current;
        if (!current) {
            return;
        }
        this.sink.setChosenIcon(icon);
        // The choice is what the daemon would resolve too, so the glyph does not wait for a round trip.
        if (icon) {
            this.sink.setSummary({ ...current, icon });
        }
        this.markEdited();
        await this.flush();
        if (!icon) {
            await this.resolveFolderIcon(current.projectId);
        }
    }

    /* Writes `<folder>/.ruimte/icon.<ext>` and lets the folder be what the glyph shows. */
    async uploadIcon(mime: string, base64: string): Promise<void> {
        await this.writeIconFile({ mime, base64 });
    }

    /* Drops the choice and the file the app wrote, so the rest of the folder gets its turn again. */
    async useFolderIcon(): Promise<void> {
        await this.writeIconFile(null);
    }

    /*
     * Gives a view an image, takes a variant away or puts one back, in one request against the rev the file is at. What
     * was edited before goes out first, so the machine writes the image over the file as this screen has it; a write
     * of another client meanwhile is taken in and the request made once more against it.
     */
    async setViewImage(
        viewId: string,
        image: ProjectSetViewImagePayload['image'],
        variant: ProjectSetViewImagePayload['variant'] = 'light'
    ): Promise<ProjectSetViewImageResult> {
        const current = this.sink.getState().current;
        if (!this.opened || !current) {
            throw new Error(i18next.t('project:error.projectNotSaved'));
        }
        const { projectId } = current;
        const send = async (): Promise<ProjectSetViewImageResult> => {
            await this.flush();
            // A flush that met a link that is down leaves the edits drafted, and a rev the machine would refuse.
            if (this.sink.getState().dirty || this.transport.status !== 'open') {
                throw new Error(i18next.t('project:error.machineDisconnected'));
            }
            return this.transport.request('project.setViewImage', { projectId, viewId, rev: this.sink.getState().rev, variant, image });
        };
        let result: ProjectSetViewImageResult;
        try {
            result = await send();
        } catch (e) {
            if (!(e instanceof TransportError && e.code === 'rev-conflict')) {
                throw e;
            }
            await this.takeInRev(projectId, this.sink.getState().rev + 1);
            result = await send();
        }
        await this.takeInRev(projectId, result.rev);
        return result;
    }

    /*
     * Takes in the document at `rev` or past it: from its event when that came already, else off the file. A file whose
     * rev went down counts too, since a save against the higher one would meet a rev-conflict every time.
     */
    private async takeInRev(projectId: string, rev: number): Promise<void> {
        this.takeHeldChange();
        if (this.sink.getState().rev >= rev) {
            return;
        }
        const read = await orNull('project.open', this.transport.request('project.open', { projectId }));
        if (read !== null && read.document.rev !== this.sink.getState().rev) {
            this.onChanged(projectId, read.document);
        }
    }

    async resolveConflict(choice: 'theirs' | 'mine'): Promise<void> {
        const { conflict, current } = this.sink.getState();
        if (!conflict || !current) {
            return;
        }
        this.sink.setConflict(null);
        this.setBase(conflict);
        if (choice === 'theirs') {
            this.documents.getState().reload(conflict, this.localOfScreen());
            this.sink.setChosenIcon(conflict.icon ?? null);
            this.sink.setCurrent({ ...current, name: conflict.name, color: conflict.color, icon: conflict.icon ?? current.icon }, conflict.rev);
            this.forgetDrafts();
            return;
        }
        this.sink.setRev(conflict.rev);
        this.markEdited();
        await this.flush();
    }

    async flush(): Promise<void> {
        this.stopSaveTimer();
        if (!this.opened) {
            return;
        }
        if (this.sink.getState().conflict) {
            throw new Error(i18next.t('project:error.projectNotSaved'));
        }
        while (this.saving || this.sink.getState().dirty) {
            const outcome = await (this.saving ?? this.save());
            if (outcome === 'offline') {
                this.keepDraft();
                return;
            }
            if (outcome === 'failed') {
                throw new Error(i18next.t('project:error.projectNotSaved'));
            }
        }
    }

    /*
     * The last save of a project on its way out. The drafts on this screen hold the edits the person let go of too, and
     * would bring the conflict back at the next open. One that another window wrote is not what they were asked about.
     */
    async flushOrDrop(leaving: LeaveAnswer): Promise<void> {
        const { conflict, current } = this.sink.getState();

        if (conflict === null || current === null || !leaving.dropsConflict()) {
            await this.flush();

            return;
        }

        this.stopSaveTimer();

        if (leaving.keepsCopy === true) {
            this.locallyDrafted = false;
        } else {
            this.forgetDrafts();
        }
    }

    /* Settles once the project is open on the daemon again after the link came back, at once when no reopen is on its way. */
    whenOpen(): Promise<void> {
        return this.resuming ?? Promise.resolve();
    }

    /* Lets go of the machine. No more events, and no timer that would write to a daemon the client left. */
    dispose(): void {
        this.opened = false;
        this.cancelHeld?.();
        this.cancelHeld = null;
        this.heldChange = null;
        this.unverified = null;
        for (const off of this.unsubscribe) {
            off();
        }
        this.unsubscribe.length = 0;
        this.stopSaveTimer();
        if (this.localTimer) {
            clearTimeout(this.localTimer);
            this.localTimer = null;
        }
    }

    private async writeIconFile(image: { mime: string; base64: string } | null): Promise<void> {
        const current = this.sink.getState().current;
        if (!current) {
            return;
        }
        await this.setChosenIcon(null);
        const { summary } = await this.transport.request('project.setIcon', { projectId: current.projectId, image });
        this.applySummary(summary);
        const { color } = await projectIconAppearance(this.transport, summary);
        if (color !== null && this.sink.getState().current?.projectId === current.projectId) {
            await this.setColor(color);
            await this.flush();
        }
    }

    private setBase(document: ProjectDocument): void {
        this.base = contentOf(document);
        this.baseRev = document.rev;
        this.baseShared = [...(document.shared ?? [])];
    }

    /* What is open on this endpoint now; the other endpoints keep what they had. */
    private remember(projectId: string | null): void {
        rememberProject(this.endpointId(), projectId, this.storage);
    }

    private async open(payload: { projectId?: string; folder?: string; createFolder?: boolean }): Promise<void> {
        if (this.opened) {
            await this.leave();
        }
        this.saveWait = null;
        this.lostSave = null;
        this.sink.setSwitching(true);
        try {
            // Before the machine answers, since a change that came between its answer and the load would be missed.
            const left = payload.projectId === undefined ? [] : await this.leftDrafts(payload.projectId);
            const result = await this.transport.request('project.open', payload);
            const ownKey = projectDraftKey(this.endpointId(), result.summary.projectId, this.aux);
            const own = readProjectDraft(this.storage, ownKey);
            const clashing = own === null ? this.clashingDraft(left, result.document) : null;
            const draftKey = clashing?.key ?? ownKey;
            const draft = clashing?.draft ?? own;
            forgetClosedProject(this.endpointId(), result.summary.projectId, this.storage);
            this.setBase(draft?.base ?? result.document);
            this.locallyDrafted = draft !== null;
            this.drafts = new Map(draft === null ? [] : [[draftKey, draft.text]]);
            const local = overlayLocal(
                result.local,
                readClientLocal(this.storage, this.endpointId(), localIdOf(result.summary.projectId, this.aux)),
                this.aux !== null
            );
            this.onLoad(result.summary);
            this.opened = true;
            this.documents.getState().load(draft?.document ?? result.document, local, stripOf(local.panels));
            // In the same tick as the canvas, so the panels never paint the project that just left.
            this.panels.load(local.panels);
            this.sink.setChosenIcon(draft?.document.icon ?? result.document.icon ?? null);
            this.sink.setCurrent(result.summary, this.baseRev);
            if (draft) {
                this.sink.setSummary({ ...result.summary, name: draft.document.name, color: draft.document.color });
                this.markEdited();
                if (clashing !== null) {
                    // Always asked about: a merge would take the draft's side where both have something the draft's base does not know.
                    this.sink.setConflict(result.document);
                } else if (result.document.rev !== draft.base.rev) {
                    this.takeHeldChange();
                    this.onChanged(result.summary.projectId, result.document);
                }
                this.scheduleSave();
            }
            this.remember(result.summary.projectId);
            this.purging = new Set();
            this.finishDeletions(
                result.summary.projectId,
                readDeletedViews(this.endpointId(), result.summary.projectId, this.aux, this.storage),
                result.document.views
            );
            // The open reply carries the fresh summary, and the full list already loads when the link opens.
            this.sink.patchProject(result.summary);
        } finally {
            this.sink.setSwitching(false);
        }
    }

    /* The drafts that auxiliary windows left which are gone, for the window that has the project. None while nobody can say which are open. */
    private async leftDrafts(projectId: string): Promise<string[]> {
        if (this.aux !== null || goneAuxDraftKeys(this.storage, this.endpointId(), projectId, []).length === 0) {
            return [];
        }

        const alive = await orNull('auxWindows', this.auxWindows(endpointKey(this.endpointId(), projectId)));

        return alive === null ? [] : goneAuxDraftKeys(this.storage, this.endpointId(), projectId, alive);
    }

    /* The first of these drafts that does not fit the file. The next one is asked about at a later open. */
    private clashingDraft(keys: readonly string[], file: ProjectDocument): { key: string; draft: ProjectDraft } | null {
        for (const key of keys) {
            const draft = readDraftOrNull(this.storage, key);

            if (draft !== null && mergeDraft(draft, contentOf(file)) === null) {
                return { key, draft };
            }
        }

        return null;
    }

    private onCanvas(state: CanvasSlice, previous: CanvasSlice): void {
        if (state.loading || previous.loading || !this.opened || !this.sink.getState().current) {
            return;
        }
        // What a merge brings in is on disk already.
        if (
            !state.merging &&
            (state.nodes !== previous.nodes ||
                state.texts !== previous.texts ||
                state.lines !== previous.lines ||
                state.edges !== previous.edges ||
                state.order !== previous.order)
        ) {
            this.markEdited();
            this.scheduleSave();
        }
        // Where the keyboard sits is what the local file keeps as the view's focused node.
        if (state.camera !== previous.camera || state.bodyFocusId !== previous.bodyFocusId) {
            this.scheduleLocal();
        }
    }

    /*
     * Views coming and going are edits; switching between them is not, which is why the store counts
     * the first kind. The view that is open and where its camera stood belong to this client.
     */
    private onDocument(state: ReturnType<DocumentAccess['getState']>, previous: ReturnType<DocumentAccess['getState']>): void {
        const current = this.sink.getState().current;
        if (state.loading || previous.loading || !this.opened || !current) {
            return;
        }
        if (state.trashed !== previous.trashed) {
            // One that left the trash without coming back into the list is purged, or deleted by another writer.
            for (const entry of previous.trashed) {
                if (!state.trashed.some((kept) => kept.view.id === entry.view.id) && !state.views.some((view) => view.id === entry.view.id)) {
                    this.purging.add(entry.view.id);
                }
            }
            this.rememberDeletions(current.projectId);
        }
        if (state.edits !== previous.edits) {
            this.markEdited();
            this.scheduleSave();
        }
        // A tab that closed or moved in a host changes the layout and nothing else.
        if (state.activeViewId !== previous.activeViewId || state.layout !== previous.layout) {
            this.scheduleLocal();
        }
    }

    private rememberDeletions(projectId: string): void {
        const viewIds = new Set([...this.documents.getState().trashed.map((entry) => entry.view.id), ...this.purging]);
        writeDeletedViews(this.endpointId(), projectId, this.aux, [...viewIds], this.storage);
    }

    /* A page that went while a deletion waited on its undo or its save leaves it in the storage, to be done now. */
    private finishDeletions(projectId: string, left: readonly string[], views: readonly ProjectView[]): void {
        for (const viewId of left.filter((id) => views.some((view) => view.id === id))) {
            this.purging.add(viewId);
            this.documents.getState().deleteView(viewId);
        }
        this.rememberDeletions(projectId);
    }

    /* Finishes what the auxiliary windows that are not in `alive` deleted, for the window that has the project. */
    finishAuxDeletions(alive: readonly string[]): void {
        const current = this.sink.getState().current;
        if (!this.opened || !current || this.aux !== null) {
            return;
        }
        const { projectId } = current;
        for (const aux of goneAuxWithDeletions(this.endpointId(), projectId, alive, this.storage)) {
            // A view that waits on an undo in this window is not in the list, and keeps it.
            this.finishDeletions(projectId, readDeletedViews(this.endpointId(), projectId, aux, this.storage), this.documents.getState().views);
            writeDeletedViews(this.endpointId(), projectId, aux, [], this.storage);
        }
    }

    /*
     * Takes over the drafts that the auxiliary windows not in `alive` left, for the window that has the project. Each
     * goes in like a change of another writer, and stays in the storage until a save or this window's own draft holds
     * it. One that does not fit changes nothing here and waits for the next open, which asks about it before anybody works
     * on this screen. Answers whether to ask again once this window is on another revision, since one is left that was made
     * on a newer one, or an open conflict holds them all back.
     */
    takeAuxDrafts(alive: readonly string[]): Promise<boolean> {
        const projectId = this.sink.getState().current?.projectId;
        if (!this.opened || projectId === undefined || this.aux !== null) {
            return Promise.resolve(false);
        }
        const keys = goneAuxDraftKeys(this.storage, this.endpointId(), projectId, alive);
        // One round at a time, or a round would meet the save of another and leave its drafts.
        const taking = this.taking.then(() => this.takeDrafts(projectId, keys));
        this.taking = fireAndForget('takeDrafts', taking);
        return taking;
    }

    private async takeDrafts(projectId: string, keys: readonly string[]): Promise<boolean> {
        const read = (key: string): ProjectDraft | null => (this.drafts.has(key) ? null : readProjectDraft(this.storage, key));
        for (const key of keys) {
            if (!(await this.settled(projectId))) {
                break;
            }
            const draft = read(key);
            if (draft === null) {
                continue;
            }
            // Merged into an older document, what others wrote before the draft would read as undone here.
            if (draft.base.rev > this.baseRev && !(await this.readFile(projectId))) {
                continue;
            }
            if (!(await this.settled(projectId))) {
                break;
            }
            if (this.takeDraft(draft)) {
                this.drafts.set(key, draft.text);
            }
        }
        const { conflict, current } = this.sink.getState();

        return (
            this.opened &&
            current?.projectId === projectId &&
            keys.map(read).some((draft) => draft !== null && (conflict !== null || draft.base.rev > this.baseRev))
        );
    }

    /* Saves first, since a save that is on its way does not hold a draft taken now and would drop it. False when this screen cannot take one. */
    private async settled(projectId: string): Promise<boolean> {
        try {
            do {
                await this.flush();
            } while (this.saving !== null);
        } catch {
            return false;
        }
        this.takeHeldChange();
        const { current, conflict } = this.sink.getState();
        return this.opened && current?.projectId === projectId && conflict === null && this.lostSave === null && this.unverified === null;
    }

    /* Takes in the file as the machine has it now, also one whose rev went down. False when the machine did not say. */
    private async readFile(projectId: string): Promise<boolean> {
        if (this.transport.status !== 'open') {
            return false;
        }
        const read = await orNull('project.open', this.transport.request('project.open', { projectId }));
        if (read !== null && read.document.rev !== this.sink.getState().rev) {
            this.onChanged(projectId, read.document);
        }
        return read !== null;
    }

    /* False when it does not fit what is on this screen. */
    private takeDraft(draft: ProjectDraft): boolean {
        const merge = this.base === null ? null : mergeDraft(draft, this.contentOfScreen(), this.documents.getState().heldNodeIds());

        if (merge === null) {
            return false;
        }

        const file = { rev: this.baseRev, shared: this.documents.getState().shared };
        this.showMerge(merge, mergedSharing(draft.base, file, draft.document.shared ?? []));
        this.markEdited();
        this.scheduleSave();

        return true;
    }

    // A drag edits on every move, so the wait runs from where it was let go.
    private markEdited(): void {
        const now = Date.now();

        this.sink.setDirty(true);
        this.saveWait = { since: now, offlineMs: 0, offlineSince: this.transport.status === 'open' ? null : now, conflicts: this.saveWait?.conflicts ?? 0 };
    }

    private noteLinkStatus(status: TransportStatus): void {
        const wait = this.saveWait;

        if (wait === null) {
            return;
        }

        if (status !== 'open' && wait.offlineSince === null) {
            wait.offlineSince = Date.now();
        }

        if (status === 'open' && wait.offlineSince !== null) {
            wait.offlineMs += Date.now() - wait.offlineSince;
            wait.offlineSince = null;
        }
    }

    // An edit made while the save was out keeps the wait going, since that edit has not landed yet.
    private noteLanded(): void {
        const wait = this.saveWait;

        if (wait === null || this.sink.getState().dirty) {
            return;
        }

        this.saveWait = null;

        const tookMs = Date.now() - wait.since;

        if (tookMs > SLOW_SAVE_MS) {
            console.info(`[project] an edit landed after ${tookMs} ms, ${wait.offlineMs} ms of it offline, after ${wait.conflicts} rev-conflict rounds`);
        }
    }

    /* A timer that is set reads as an edit still to be saved (`wholeSaveBlock`), so stopping it clears it too. */
    private stopSaveTimer(): void {
        if (this.saveTimer) {
            clearTimeout(this.saveTimer);
            this.saveTimer = null;
        }
    }

    private scheduleSave(): void {
        this.stopSaveTimer();
        this.saveTimer = setTimeout(() => {
            this.saveTimer = null;
            void this.save();
        }, this.saveDelayMs);
    }

    private scheduleLocal(): void {
        if (this.localTimer) {
            clearTimeout(this.localTimer);
        }
        this.localTimer = setTimeout(() => {
            this.localTimer = null;
            this.saveLocal();
        }, this.localDelayMs);
    }

    /* Writes the grid now, without the save clock, for a caller whose next step has another window read it. */
    keepLocal(): void {
        if (this.localTimer) {
            clearTimeout(this.localTimer);
            this.localTimer = null;
        }
        this.saveLocal();
    }

    /* Writes what is pending now, so a project that is on its way out takes its own state with it. */
    private flushLocal(): void {
        if (this.localTimer) {
            this.keepLocal();
        }
    }

    private saveLocal(): void {
        const current = this.sink.getState().current;
        if (!this.opened || !current) {
            return;
        }
        const local = withoutSessionLayout(this.localOfScreen(), this.panels.sessionIds(), openableViewIds(this.documents.getState().views));
        // This client's own copy first, so the machine only has to be where a client that never saw the project starts.
        writeClientLocal(this.storage, this.endpointId(), localIdOf(current.projectId, this.aux), local);
        if (this.aux === null && this.transport.status === 'open') {
            void fireAndForget(
                'project.save-local',
                this.transport.request('project.save-local', { projectId: current.projectId, local: withoutClientBrowserState(local) })
            );
        }
    }

    private localOfScreen(): ProjectLocal {
        return { ...this.documents.getState().exportLocal(), panels: this.panels.export() };
    }

    private keepDraft(): void {
        const { current, rev } = this.sink.getState();
        if (!this.opened || !current || !this.base) {
            return;
        }
        const key = projectDraftKey(this.endpointId(), current.projectId, this.aux);
        const text = writeProjectDraft(
            this.storage,
            key,
            { version: PROJECT_VERSION, ...this.base, rev: this.baseRev, shared: this.baseShared },
            { version: PROJECT_VERSION, ...this.contentOfScreen(), rev, shared: [...this.documents.getState().shared] }
        );
        // The one just written holds the edits of the others too.
        this.drafts.delete(key);
        this.forgetDrafts();
        this.drafts.set(key, text);
        this.locallyDrafted = true;
    }

    /* The edits on this screen are saved or let go of, so their drafts go. One another window keeps for itself stays. */
    private forgetDrafts(): void {
        for (const [key, text] of this.drafts) {
            dropProjectDraft(this.storage, key, text);
        }
        this.drafts.clear();
        this.locallyDrafted = false;
    }

    private save(): Promise<SaveOutcome> {
        // A save goes against the newest rev this client heard of, never one a held change already moved past.
        this.takeHeldChange();
        if (this.saving) {
            // One write at a time; the edits made meanwhile ride the next one.
            return this.saving.then((outcome) => (outcome === 'saved' && this.sink.getState().dirty ? this.save() : outcome));
        }
        const { current, rev, conflict } = this.sink.getState();
        if (!this.opened || !current) {
            return Promise.resolve('saved');
        }
        if (conflict) {
            return Promise.resolve('failed');
        }
        // A link that is down keeps the edit dirty for the resume to write, rather than a request that can only fail.
        if (this.transport.status !== 'open') {
            return Promise.resolve('offline');
        }
        const content = this.contentOfScreen();
        const shared = [...this.documents.getState().shared];

        // An edit taken back before its save went out, as a drag that left its canvas is, leaves nothing to write.
        if (this.base !== null && rev === this.baseRev && sameContent(content, this.base) && same(shared, this.baseShared)) {
            this.sink.setDirty(false);
            this.sink.setError(null);
            this.forgetDrafts();
            this.saveWait = null;

            return Promise.resolve('saved');
        }

        this.sink.setDirty(false);
        this.saving = this.transport
            .request('project.save', { projectId: current.projectId, baseRev: rev, content, shared })
            .then((result) => {
                this.tookSave(current.projectId, content, shared, result.rev);
                return 'saved' as const;
            })
            .catch(async (e: unknown) => {
                this.sink.setDirty(true);
                const conflicted = e instanceof TransportError && e.code === 'rev-conflict';
                const timedOut = e instanceof TransportError && e.code === 'timeout';
                if (timedOut) {
                    this.lostSave = { content, shared };
                }
                if (conflicted || timedOut) {
                    if (conflicted && this.saveWait !== null) {
                        this.saveWait.conflicts += 1;
                    }
                    this.takeHeldChange();
                    if (this.lostSave !== null && this.sink.getState().rev === rev) {
                        await this.findLostSave(current.projectId, this.lostSave);
                    }
                    /* A change that landed while this save was on its way has already been merged in,
                       rev and all, so the write only has to be made again against it. If the rev has
                       not moved the watcher's event is still coming, and carries what to merge with. */
                    if (this.sink.getState().rev !== rev) {
                        this.scheduleSave();
                        return 'saved' as const;
                    }
                    if (conflicted) {
                        return 'failed' as const;
                    }
                }
                if (isConnectionError(e)) {
                    return 'offline' as const;
                }
                /* The machine refuses the whole document, so the next save would be refused the same way.
                   Taking the design back where the last save had it lets that one through instead. */
                if (
                    e instanceof TransportError &&
                    e.code === 'design-folder-taken' &&
                    this.base !== null &&
                    restoreDesignFolders({ views: this.base.views, shared: this.baseShared }, this.documents)
                ) {
                    useToasts.getState().show({ kind: 'error', title: i18next.t('project:error.projectNotSaved'), description: e.message });
                    return 'failed' as const;
                }
                this.sink.setError(messageOf(e, i18next.t('project:error.projectNotSaved')));
                return 'failed' as const;
            })
            .finally(() => {
                this.saving = null;
            });
        return this.saving;
    }

    /*
     * A save whose answer ran out of time may have landed, and the machine tells every client of a write
     * but the one that made it. So the file is asked, or each later save meets a rev-conflict nothing resolves.
     */
    private async findLostSave(projectId: string, lost: SentSave): Promise<void> {
        const result = await orNull('project.open', this.transport.request('project.open', { projectId }));
        this.takeHeldChange();
        if (result === null || result.document.rev === this.sink.getState().rev) {
            return;
        }
        if (sameContent(contentOf(result.document), lost.content) && same(result.document.shared ?? [], lost.shared)) {
            this.tookSave(projectId, lost.content, lost.shared, result.document.rev);
        } else {
            this.onChanged(projectId, result.document);
        }
    }

    /* The file now holds what went out, which is what the next merge measures against. */
    private tookSave(projectId: string, content: ProjectContent, shared: string[], rev: number): void {
        this.base = content;
        this.baseRev = rev;
        this.baseShared = shared;
        this.sink.setRev(rev);
        this.sink.setError(null);
        this.lostSave = null;
        this.forgetDrafts();
        const landed = [...this.purging].filter((viewId) => !content.views.some((view) => view.id === viewId));
        if (landed.length > 0) {
            for (const viewId of landed) {
                this.purging.delete(viewId);
            }
            this.rememberDeletions(projectId);
        }
        this.noteLanded();
    }

    /*
     * Why a change that must land whole cannot be saved right now: a project that is not open, a link
     * that is down, a conflict waiting on a person, or anything else still on its way to the file. Asked
     * after `flush`, which comes back on a link that went down with the edits only drafted.
     */
    wholeSaveBlock(): WholeSaveBlock | null {
        const { current, conflict, dirty } = this.sink.getState();
        if (!this.opened || !current) {
            return 'closed';
        }
        if (conflict) {
            return 'conflict';
        }
        if (this.transport.status !== 'open') {
            return 'offline';
        }
        if (dirty || this.saving !== null || this.saveTimer !== null || this.heldChange !== null || this.unverified !== null) {
            return 'unsaved';
        }
        return null;
    }

    /*
     * Saves the screen now, once, against the rev it was made on: a change made right after `wholeSaveBlock`
     * answered null, so this write holds that change alone. Unlike an ordinary save it is never written again
     * on its own: after a rev-conflict the change is taken back and the other writer's taken in, so the caller
     * weighs it again on what the file now holds. A refusal takes it back too. An answer that was lost, to a
     * link that dropped or to the clock, leaves it on screen until the file says whether it landed. One that
     * cannot be taken back, since what it touched was edited meanwhile, stays on screen as a conflict to answer.
     */
    async saveWhole(change: WholeChange): Promise<WholeSaveOutcome> {
        this.stopSaveTimer();
        const { current, rev } = this.sink.getState();
        if (!this.opened || !current || this.saving !== null || this.transport.status !== 'open') {
            this.takeBack(change);
            return { status: 'offline' };
        }
        const content = this.contentOfScreen();
        const shared = [...this.documents.getState().shared];
        this.sink.setDirty(false);
        let outcome = { status: 'saved' } as WholeSaveOutcome;
        let timedOut = false;
        const saving = this.transport
            .request('project.save', { projectId: current.projectId, baseRev: rev, content, shared })
            .then(
                (result) => {
                    this.tookSave(current.projectId, content, shared, result.rev);
                    return 'saved' as const;
                },
                (e: unknown) => {
                    // An answer that ran out of time says as little as a link that dropped: the machine may still have written it.
                    timedOut = e instanceof TransportError && e.code === 'timeout';
                    if (isConnectionError(e) || timedOut) {
                        // Written again only if the file shows it never landed, and then without it (`resume`).
                        this.unverified = change;
                        outcome = { status: 'unknown' };
                        return 'offline' as const;
                    }
                    this.takeBack(change);
                    if (e instanceof TransportError && e.code === 'rev-conflict') {
                        outcome = { status: 'conflict' };
                        return 'saved' as const;
                    }
                    outcome = {
                        status: 'refused',
                        code: e instanceof TransportError ? e.code : 'project-not-saved',
                        message: messageOf(e, i18next.t('project:error.projectNotSaved'))
                    };
                    return 'failed' as const;
                }
            )
            .finally(() => {
                this.saving = null;
            });
        this.saving = saving;
        await saving;
        if (outcome.status === 'conflict') {
            await this.takeInRev(current.projectId, rev + 1);
        }
        if (timedOut) {
            // The link never went down, so no status will wake the check: the file is asked now.
            this.onStatus(this.transport.status);
        }
        return outcome;
    }

    /*
     * A change whose answer was lost leaves the screen before the project does, so neither a draft nor a
     * save on the way out writes it unchecked. The file says on the next open whether it landed.
     */
    private takeBackUnverified(): void {
        const unverified = this.unverified;
        this.unverified = null;
        if (unverified !== null) {
            this.takeBack(unverified);
        }
    }

    /* A change that did not land goes off the screen, and the project is clean again when nothing else was edited meanwhile. */
    private takeBack(change: WholeChange): void {
        if (!change.undo()) {
            /* What it touched moved meanwhile, so it cannot be picked out from the edits made since. Reading the
               file over the screen would drop those too, so nothing is written until a person chose between them. */
            if (this.base !== null) {
                this.sink.setDirty(true);
                this.sink.setConflict(this.sink.getState().conflict ?? { version: PROJECT_VERSION, ...this.base, rev: this.baseRev, shared: this.baseShared });
            }
            return;
        }
        if (this.base !== null && sameContent(this.contentOfScreen(), this.base) && same(this.documents.getState().shared, this.baseShared)) {
            this.stopSaveTimer();
            this.sink.setDirty(false);
        }
    }

    private holdChange(projectId: string, document: ProjectDocument): void {
        if (this.nextFrame === null) {
            this.onChanged(projectId, document);
            return;
        }
        // Another project's document is no newer version of the held one, so that one goes in first.
        if (this.heldChange !== null && this.heldChange.projectId !== projectId) {
            this.takeHeldChange();
        }
        this.heldChange = { projectId, document };
        this.cancelHeld ??= this.nextFrame(() => {
            this.cancelHeld = null;
            this.takeHeldChange();
        });
    }

    /* Takes in the document still held, before anything reads the rev or the base it moves on. */
    private takeHeldChange(): void {
        this.cancelHeld?.();
        this.cancelHeld = null;
        const held = this.heldChange;
        this.heldChange = null;
        if (held !== null) {
            this.onChanged(held.projectId, held.document);
        }
    }

    private onChanged(projectId: string, document: ProjectDocument): void {
        const { current, dirty } = this.sink.getState();
        if (!this.opened || !current || current.projectId !== projectId) {
            return;
        }
        /* A merge now would move the rev under the open dialog, and "Keep mine" would then write
           against a rev that is gone. The dialog answers the newest document instead. */
        if (this.sink.getState().conflict) {
            this.sink.setConflict(document);
            return;
        }
        /* Merged first on a clean screen too. A load swaps every editor out and blanks the canvas
           until it is measured, which a view renamed in another client should not cost. */
        if (this.adopt(document)) {
            return;
        }
        if (dirty || this.saving) {
            this.sink.setConflict(document);
            return;
        }
        this.setBase(document);
        this.documents.getState().reload(document, this.localOfScreen());
        this.sink.setChosenIcon(document.icon ?? null);
        this.sink.setCurrent({ ...current, name: document.name, color: document.color, icon: document.icon ?? current.icon }, document.rev);
    }

    /*
     * Takes in what another writer changed, beside this client's own edits. An agent adding a node or
     * a second client moving one is not something to ask a person about. The rev goes along, so the
     * next save is made against the file as it now stands; a real conflict answers false and gets the
     * dialog (or, on a clean screen, the whole document).
     */
    private adopt(document: ProjectDocument): boolean {
        if (!this.base || !this.sink.getState().current) {
            return false;
        }
        const merge = mergeProject(this.base, this.contentOfScreen(), contentOf(document), this.documents.getState().heldNodeIds());
        if (!merge.ok) {
            console.debug(`[project] the canvas could not take in rev ${document.rev}: ${merge.reason}`);
            return false;
        }
        /* Which file a view is in is the folder's answer, as when a colleague's pull shares one, except for a
           view this person made private since the last save, or shared while nobody else saved. */
        const shared = mergedSharing({ rev: this.baseRev, shared: this.baseShared }, document, this.documents.getState().shared);
        this.setBase(document);
        this.sink.setRev(document.rev);
        this.showMerge(merge, shared);
        this.documents.getState().takeAccounts(document.accounts ?? {});
        return true;
    }

    private showMerge({ content, changes }: Extract<ProjectMerge, { ok: true }>, shared: string[]): void {
        const { current, chosenIcon } = this.sink.getState();
        const { name, color, icon } = content;
        if (!current) {
            return;
        }
        if (name !== current.name || color !== current.color || !same(icon, chosenIcon ?? undefined)) {
            this.sink.setChosenIcon(icon ?? null);
            this.sink.setSummary({ ...current, name, color, icon: icon ?? current.icon });
        }
        this.documents.getState().applyMerge(content.views, changes.canvases, shared, content.flags ?? {});
    }

    /* The project as it stands on this screen, unsaved edits and the views still waiting on an undo included: what a save writes and a merge holds. */
    private contentOfScreen(): ProjectContent {
        const { current, chosenIcon } = this.sink.getState();
        return {
            name: current?.name ?? '',
            color: current?.color ?? '',
            ...(chosenIcon ? { icon: chosenIcon } : {}),
            views: this.documents.getState().fileViews(),
            // Always sent, empty too: a save without flags keeps the ones on disk, so taking the last one off has to say so.
            flags: this.documents.getState().flags
        };
    }

    /* The daemon saw a project's icon, name or color change; only the breadcrumb has to follow. A name or color picked here that the file does not have yet stays. */
    private applySummary(summary: ProjectSummary): void {
        const { current } = this.sink.getState();
        this.sink.patchProject(summary);
        if (this.opened && current?.projectId === summary.projectId) {
            this.sink.setSummary({
                ...summary,
                ...(this.base !== null && current.name !== this.base.name ? { name: current.name } : {}),
                ...(this.base !== null && current.color !== this.base.color ? { color: current.color } : {})
            });
        }
    }

    private async resolveFolderIcon(projectId: string): Promise<void> {
        const projects = await orNull('refreshList', this.refreshList());
        const summary = projects?.find((project) => project.projectId === projectId);
        if (summary) {
            this.applySummary(summary);
        }
    }

    private onStatus(status: TransportStatus): void {
        this.noteLinkStatus(status);
        if (status === 'open' && this.opened && this.sink.getState().current) {
            const resuming = this.resume().finally(() => {
                if (this.resuming === resuming) {
                    this.resuming = null;
                }
            });
            this.resuming = resuming;
        }
    }

    /*
     * The link came back with a project on screen. The daemon is asked for it again, since one that
     * restarted holds nothing open, but its document only reaches the screen when the file moved on
     * meanwhile, through the same path as any change from disk. The editors, the grid and the cameras
     * stay as they are, and the edits made while the link was down go out now.
     */
    private async resume(): Promise<void> {
        const current = this.sink.getState().current;
        if (!current) {
            return;
        }
        try {
            const result = await this.transport.request('project.open', { projectId: current.projectId });
            if (this.sink.getState().current?.projectId !== current.projectId) {
                return;
            }
            this.takeHeldChange();
            /* A change saved whole whose answer was lost stays only when the file holds it, and is taken
               back before anything is written again, so it is never saved a second time on its own. */
            const unverified = this.unverified;
            this.unverified = null;
            if (unverified !== null && !unverified.landed(result.document)) {
                this.takeBack(unverified);
            }
            if (result.document.rev !== this.sink.getState().rev) {
                this.onChanged(current.projectId, result.document);
            }
            await this.flush();
            this.saveLocal();
            await this.afterResume();
            this.sink.patchProject(result.summary);
        } catch (e) {
            if (!isConnectionError(e)) {
                this.sink.setError(messageOf(e, i18next.t('project:error.reopenFailed')));
            }
        }
    }
}
