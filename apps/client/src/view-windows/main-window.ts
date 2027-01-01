import { auxWindowKey, splitAuxWindowKey } from '@ruimte/desktop-bridge';
import { dropAuxLocals } from '@/clients/project/client-local';
import { runMenuCommand } from '@/commands/run';
import { desktop } from '@/desktop/bridge';
import { locateView } from '@/layout/split';
import { offerViewUndo } from '@/project/view-trash';
import { useDocument } from '@/state/document';
import { useHandedView } from '@/state/handed-view';
import { splitKey } from '@/state/keys';
import { currentProjectKey, useProject } from '@/state/project';
import { browserStorage } from '@/state/stored-json';
import { provideViewHomes } from '@/state/view-homes';
import { fireAndForget } from '@/transport-api/transport';
import { windowWorkspace } from '@/workspace/window';
import { dropHandedDeletion, followHandedDeletions, readHandedDeletions } from './handed-deletions';
import { readWindowMessage, tellWindow } from './messages';
import { awayViewsOf, followAuxViews, pruneAuxViews } from './registry';
import { answerWindow, isGranted, isOfProject, moveToNewWindow, resetWindows, takeFromWindow, ungrant } from './windows';

/* How long a closing project waits for its auxiliary windows to let go of it. */
const LEAVE_WAIT_MS = 3000;

/* More messages than this for a project in the back are dropped, so a window nobody returns to holds no growing list. */
const HELD_LIMIT = 16;

interface MainWindowState {
    /* The project on screen, by the key the shell knows it by. */
    project: string | null;

    /* The ids of its auxiliary windows that are open. */
    alive: string[];

    /* The auxiliary window that has each view this window may not show. */
    away: Map<string, string>;

    /* A draft of an auxiliary window that is gone is newer than what this window has of the project. */
    draftWaits: boolean;
}

const state: MainWindowState = { project: null, alive: [], away: new Map(), draftWaits: false };

function awayWindowOf(viewId: string): string | null {
    return isGranted(viewId) ? null : (state.away.get(viewId) ?? null);
}

/* The list is right and this grid is not: a view an auxiliary window has leaves this one. */
function heal(): void {
    for (const viewId of state.away.keys()) {
        const { layout } = useDocument.getState();

        if (!isGranted(viewId) && layout !== null && locateView(layout, viewId) !== null) {
            useDocument.getState().closeViewTab(viewId);
        }
    }
}

function recompute(): void {
    state.away = state.project === null ? new Map() : awayViewsOf(state.project, state.alive);

    // A grant only bridges the moment before the list agrees that a view is this window's.
    const settled = useDocument
        .getState()
        .views.map((view) => view.id)
        .filter((viewId) => isGranted(viewId) && !state.away.has(viewId));

    ungrant(settled);
    heal();
}

/* Never while the app quits: an auxiliary window that closes then is not in `alive`, and still comes back at the next start. */
function prune(project: string, alive: readonly string[]): void {
    const { endpointId, id } = splitKey(project);
    dropAuxLocals(browserStorage(), endpointId, id, alive);
    pruneAuxViews(project, alive);
    windowWorkspace()?.connection.projects.finishAuxDeletions(alive);
    void fireAndForget('takeDrafts', takeDrafts(project, alive));
}

async function takeDrafts(project: string, alive: readonly string[]): Promise<void> {
    const waits = (await windowWorkspace()?.connection.projects.takeAuxDrafts(alive)) ?? false;

    if (state.project === project) {
        state.draftWaits = waits;
    }
}

/* This window moved on to another revision, which may be the one a draft waits for. */
async function takeWaitingDrafts(): Promise<void> {
    const { project } = state;
    state.draftWaits = false;

    if (project === null) {
        return;
    }

    // Asked again, since a window that opened meanwhile keeps its draft.
    const alive = await desktop()?.auxWindows?.(project);

    if (alive !== undefined && state.project === project) {
        await takeDrafts(project, alive);
    }
}

async function refresh(opened: boolean): Promise<void> {
    const project = state.project;

    if (project === null) {
        return;
    }

    const alive =
        (await desktop()
            ?.auxWindows?.(project)
            .catch(() => [])) ?? [];

    if (state.project !== project) {
        return;
    }

    state.alive = alive;

    if (opened) {
        prune(project, alive);

        for (const aux of alive) {
            tellWindow(auxWindowKey(project, aux), { type: 'ready' });
        }
    }

    recompute();

    if (opened) {
        takeDeletions(true);
        useHandedView.setState({ settled: project });
    }
}

/* The auxiliary window each deletion below came from, by the view, until its Undo stands no more. */
const reopenIn = new Map<string, string>();

/*
 * An auxiliary window went with its last view, which a person deleted there. The trash and the Undo are this
 * window's, and the view stands in no grid here. A view made a moment ago may not be in this document yet, so
 * its deletion waits for it, but not past `opened`: a project that just opened has every view there is.
 */
function takeDeletions(opened: boolean): void {
    const { project } = state;

    if (project === null) {
        return;
    }

    for (const { viewId, aux } of readHandedDeletions(project)) {
        const view = useDocument.getState().views.find((candidate) => candidate.id === viewId);

        if (view === undefined) {
            if (opened) {
                dropHandedDeletion(project, viewId);
            }

            continue;
        }

        reopenIn.set(viewId, aux);
        useDocument.getState().trashView(viewId);
        dropHandedDeletion(project, viewId);
        offerViewUndo(useDocument, viewId, view.name ?? viewId);
    }
}

/* A view an Undo brought back is in the list again, and goes to a window of its own as it had one. */
function reopenRestored(): void {
    const { trashed, views } = useDocument.getState();

    for (const [viewId, aux] of reopenIn) {
        if (trashed.some((entry) => entry.view.id === viewId)) {
            continue;
        }

        reopenIn.delete(viewId);

        if (views.some((view) => view.id === viewId)) {
            // That window stays open when a person kept it for its text, and asks for no views any more.
            void fireAndForget('moveToNewWindow', moveToNewWindow([viewId], undefined, state.alive.includes(aux) ? undefined : aux));
        }
    }
}

function follow(): void {
    const project = currentProjectKey();

    if (project === state.project) {
        return;
    }

    state.project = project;
    state.alive = [];
    state.away = new Map();
    state.draftWaits = false;
    useHandedView.setState({ settled: null });
    resetWindows();
    void fireAndForget('refresh', refresh(true));
}

/*
 * A person closed an auxiliary window, which closes what stood in it. Nothing opens here, and its
 * views can be shown here again. A project that is not on screen loses the record the next time it opens.
 */
function forget(key: string): void {
    held = held.filter(({ from }) => from !== key);

    const aux = splitAuxWindowKey(key);

    if (aux === null || aux.project !== state.project) {
        return;
    }

    state.alive = state.alive.filter((other) => other !== aux.id);
    prune(aux.project, state.alive);
    recompute();
}

/* Messages for a project this window keeps as a tab in the back, until the window shows that project. */
let held: { from: string; text: string }[] = [];

/* The commands that ran here. An auxiliary window asks again when this one says it is `ready`, also while the first ask is still on its way or held. */
const ran = new Set<string>();

function take(from: string, text: string): void {
    if (!isOfProject(from)) {
        if (held.length < HELD_LIMIT) {
            held.push({ from, text });
        }

        return;
    }

    const message = readWindowMessage(text);

    if (message?.type === 'give') {
        takeFromWindow(from, message.items, null);

        return;
    }

    if (message === null || answerWindow(from, message)) {
        return;
    }

    if (message.type === 'run') {
        tellWindow(from, { type: 'ran', id: message.id });

        if (!ran.has(message.id)) {
            ran.add(message.id);
            runMenuCommand(message.command);
        }
    }
}

function takeHeld(): void {
    const due = held.filter(({ from }) => isOfProject(from));

    if (due.length === 0) {
        return;
    }

    held = held.filter((message) => !due.includes(message));

    for (const { from, text } of due) {
        take(from, text);
    }
}

/* The window that has the project tracks which views its auxiliary windows have, so its own grid leaves those alone. */
export function startMainWindow(): () => void {
    const shell = desktop();

    provideViewHomes({
        elsewhere: (viewId) => awayWindowOf(viewId) !== null,
        reach: (viewId, nodeId) => {
            const aux = awayWindowOf(viewId);

            if (aux === null || state.project === null) {
                return;
            }

            const key = auxWindowKey(state.project, aux);
            shell?.openWindow?.(key);
            tellWindow(key, { type: 'show', viewId, nodeId });
        }
    });

    follow();
    takeHeld();

    const stops = [
        useProject.subscribe((now, before) => {
            follow();
            takeHeld();

            if (state.draftWaits && now.rev !== before.rev) {
                void fireAndForget('takeWaitingDrafts', takeWaitingDrafts());
            }
        }),
        useDocument.subscribe((document, before) => {
            if (document.trashed !== before.trashed) {
                reopenRestored();
            }

            // Never halfway a merge, which still reads the list it just wrote.
            if (!document.loading && !document.merging && (document.views !== before.views || before.merging)) {
                takeDeletions(false);
            }
        }),
        followAuxViews(recompute),
        followHandedDeletions(() => takeDeletions(false)),
        shell?.onAuxWindows?.(() => void fireAndForget('refresh', refresh(false))),
        shell?.onAuxWindowClosed?.(forget),
        shell?.onWindowMessage?.(take)
    ];

    return () => {
        for (const stop of stops) {
            stop?.();
        }

        provideViewHomes(null);
        state.project = null;
        state.alive = [];
        state.away = new Map();
        state.draftWaits = false;
        useHandedView.setState({ settled: null });
        ran.clear();
        reopenIn.clear();
        resetWindows();
    };
}

/*
 * An auxiliary window is a client of the project too. The machine ends what a project runs only once
 * its last client let go, so this waits until the windows are gone before the project closes.
 */
export async function closeAuxWindowsOf(project: string): Promise<void> {
    const shell = desktop();
    const list = shell?.auxWindows;
    const watch = shell?.onAuxWindows;

    if (list === undefined || watch === undefined) {
        return;
    }

    const alive = await list(project).catch(() => []);

    if (alive.length === 0) {
        return;
    }

    await new Promise<void>((resolve) => {
        const done = (): void => {
            clearTimeout(timer);
            stop();
            resolve();
        };

        const timer = setTimeout(done, LEAVE_WAIT_MS);

        const stop = watch(() => {
            void fireAndForget(
                'auxWindows',
                list(project).then((left) => {
                    if (left.length === 0) {
                        done();
                    }
                })
            );
        });

        for (const aux of alive) {
            tellWindow(auxWindowKey(project, aux), { type: 'leave' });
        }
    });

    const { endpointId, id } = splitKey(project);
    dropAuxLocals(browserStorage(), endpointId, id);
    pruneAuxViews(project, []);
}
