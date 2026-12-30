import { isApplePlatform } from '@adecore/ui';
import type { ProjectSummary } from '@ruimte/contracts';
import { closeListedProjectLocally } from '@/clients/project/list';
import { desktop, type DesktopBridge, type WindowPoint } from '@/desktop/bridge';
import type { AuxWindowsOf } from '@/project/leave';
import { confirmLeavingConflict } from '@/project/leave-conflict';
import { closeProject, dropDrawn, isOpenHere, openProject, projectSwitch } from '@/project/open';
import { detachWindowTab, dropWindowTab, isOnlyTab, restoreWindowTabs, tabAfterClosing, useWindowTabs } from '@/project/window-tabs';
import { endpointKey, splitKey } from '@/state/keys';
import type { LeaveAnswer } from '@/state/project';
import { useSettings } from '@/state/settings';
import { unkeptTextMayGo } from '@/state/unsaved-close';
import { auxWindowId } from '@/state/window-target';
import { transportFor } from '@/transport';
import { fireAndForget } from '@/transport-api/transport';
import { departing, leaveWorkspace, showStart, workspaceIsLive, type Departure } from '@/workspace/connections';

/* The way out of a project comes with the workspace, since the start screen has nothing to leave. */
function loadLeave(): Promise<typeof import('@/project/leave')> {
    return import('@/project/leave');
}

/* Whether this app opens windows of its own. The desktop shell does; a browser tab has its own ways. */
export function canOpenWindows(shell: Pick<DesktopBridge, 'openWindow'> | null = desktop()): boolean {
    return typeof shell?.openWindow === 'function';
}

export function canMoveToNewWindow(): boolean {
    return typeof desktop()?.moveToNewWindow === 'function';
}

export function openNewWindow(): void {
    desktop()?.openWindow?.(null);
}

export function openInNewWindow(endpointId: string, projectId: string, { viewId, at }: { viewId?: string; at?: WindowPoint } = {}): void {
    desktop()?.openWindow?.(endpointKey(endpointId, projectId), viewId, at);
}

// The last window stays open on the start screen when its last project closes.
async function closeShownProject({ workspace }: Departure, leaving: LeaveAnswer): Promise<void> {
    const closeWindow = desktop()?.closeWindowIfOthers;

    if (!closeWindow) {
        await closeProject(leaving);

        return;
    }

    await workspace.connection.projects.closeProject(leaving);

    // A project picked meanwhile opens here once this one is closed, so it keeps the window.
    if (projectSwitch.busy || !(await closeWindow().catch(() => false))) {
        showStart();
    }
}

/*
 * The daemon can close a background project without switching the window to it. Answers false when the
 * project stays open: the person kept an open conflict, an edit could not be saved here or in an auxiliary window, or the tab
 * beside it did not open. The auxiliary windows go once everything is saved everywhere, before the machine hears of the close.
 */
export async function closeProjectOn(endpointId: string, summary: ProjectSummary, aux: AuxWindowsOf): Promise<boolean> {
    const key = endpointKey(endpointId, summary.projectId);

    if (!(await aux.save())) {
        return false;
    }

    const next = isOpenHere(endpointId, summary.projectId) ? tabAfterClosing(key) : null;
    const departure = isOpenHere(endpointId, summary.projectId) && workspaceIsLive() ? departing() : null;

    if (next !== null) {
        // With tabs the window moves to the tab beside it first, and the project closes once it is off screen.
        const { endpointId: nextEndpointId, id: nextProjectId } = splitKey(next);

        if ((await openProject(nextEndpointId, nextProjectId)) !== 'done' || isOpenHere(endpointId, summary.projectId)) {
            return false;
        }
    } else if (departure !== null) {
        const { leaveAsked, saidLeft } = await loadLeave();

        return saidLeft(
            await leaveAsked(departure, { text: 'window' }, async (leaving) => {
                await departure.workspace.connection.projects.saveForLeaving(leaving);

                if (!(await aux.leave())) {
                    return false;
                }

                // The switcher gives each project the whole window.
                if (useSettings.getState().projectNavigation !== 'tabs' || isOnlyTab(key)) {
                    await closeShownProject(departure, leaving);
                } else {
                    await closeProject(leaving);
                }

                return true;
            })
        );
    }

    // Opened here again while the auxiliary windows left is a later choice than this close.
    if (!(await aux.leave()) || (isOpenHere(endpointId, summary.projectId) && workspaceIsLive())) {
        return false;
    }

    const transport = transportFor(endpointId);

    if (transport?.status === 'open') {
        await fireAndForget('project.close', transport.request('project.close', { projectId: summary.projectId }));
    }

    // This client can close its copy even while the machine is offline.
    closeListedProjectLocally(endpointId, summary);
    dropDrawn(endpointId, summary.projectId);

    return true;
}

/* Cmd-click on macOS, Ctrl-click elsewhere: a project opens in a window of its own, the way a link opens in a new tab. */
export function wantsNewWindow(
    event: { metaKey: boolean; ctrlKey: boolean },
    apple = isApplePlatform(),
    shell: Pick<DesktopBridge, 'openWindow'> | null = desktop()
): boolean {
    return canOpenWindows(shell) && (apple ? event.metaKey : event.ctrlKey);
}

export interface MoveDeps {
    shell: Pick<DesktopBridge, 'moveToNewWindow'> | null;
    departing(): Departure | null;
    confirm(): Promise<LeaveAnswer | null>;
    /* Saves what is on screen and lets go of the project, which the window still draws. */
    leave(leaving: LeaveAnswer): Promise<void>;
    toStart(): void;
    /* Opens a project here: the tab beside the one that went, or the project itself again when the shell did not take it. */
    show(key: string): Promise<void>;
}

const REAL_MOVE: MoveDeps = {
    shell: null,
    departing,
    confirm: confirmLeavingConflict,
    leave: leaveWorkspace,
    toStart: showStart,
    show: async (key) => {
        const { endpointId, id } = splitKey(key);
        await openProject(endpointId, id);
    }
};

/*
 * Hands the project on screen to another window. This one lets go of it first, which saves its last edits, so nothing
 * can fail once the shell has given it away. Then the window goes on to `next` or the start screen; a shell that did not
 * take the project gets it opened here again. Until one of them is in, the project that left takes no edits.
 */
async function handOver(departure: Departure, next: string | null, deps: Omit<MoveDeps, 'shell'>, give: () => Promise<boolean>): Promise<boolean> {
    const { leaveAsked, saidLeft } = await loadLeave();
    let shows: string | null = null;

    const given = saidLeft(
        await leaveAsked(departure, { confirm: deps.confirm, text: 'project' }, async (leaving) => {
            await deps.leave(leaving);

            const taken = await give().catch(() => false);
            shows = taken ? next : departure.key;

            if (shows === null) {
                deps.toStart();
            }

            return taken;
        })
    );

    // A project picked meanwhile was waiting for this, and it is where the person wants to be.
    if (shows !== null && !projectSwitch.busy) {
        await fireAndForget('deps.show', deps.show(shows));
    }

    return given;
}

/*
 * To Home, with the project left as it is: it stays open on its machine and in the menu, and its sessions go on.
 * False when there is no project to leave, when a person stays for a conflict nobody settled, and when an edit could
 * not be saved, which would be gone with the workspace.
 */
export async function goHome(): Promise<boolean> {
    const departure = departing();

    if (departure === null || auxWindowId() !== null) {
        return false;
    }

    const { leaveForStart, saidLeft } = await loadLeave();

    return saidLeft(await leaveForStart(departure));
}

/*
 * The project on screen, into a window of its own, whose corner goes to `at` when given. What is on
 * screen reaches its files first, so the new window reads what this one showed; the shell hands the
 * project over in one step, and only then does this window let go of it: for the tab beside it when
 * the window has tabs, or else for the start screen. An edit that cannot be saved keeps the project here.
 */
export async function moveToNewWindow({ at, ...overrides }: Partial<MoveDeps> & { at?: WindowPoint } = {}): Promise<boolean> {
    const deps: MoveDeps = { ...REAL_MOVE, shell: desktop(), ...overrides };
    const move = deps.shell?.moveToNewWindow;
    const departure = deps.departing();
    if (!move || departure === null) {
        return false;
    }
    return handOver(departure, tabAfterClosing(departure.key), deps, async () => {
        if (!(await move(at, departure.key))) {
            return false;
        }
        dropWindowTab(departure.key);
        return true;
    });
}

/*
 * A tab dragged out of the window, into a window of its own at `at`, for a shell that cannot follow
 * the pointer. The tab on screen moves with what it shows; another tab opens there and leaves this
 * window, or raises the window that has it.
 */
export async function tearOffTab(key: string, at: WindowPoint): Promise<void> {
    if (departing()?.key === key) {
        await moveToNewWindow({ at });
        return;
    }
    if (!(await unkeptTextMayGo(key))) {
        return;
    }
    // Let go of first: the shell raises a window that still keeps the project instead of opening one.
    dropWindowTab(key);
    const { endpointId, id } = splitKey(key);
    openInNewWindow(endpointId, id, { at });
}

export function canDragTabs(): boolean {
    return typeof desktop()?.tabDrag === 'function';
}

/* The start of the drag under way, which its end waits for: a quick release can come before the start is through. */
let dragStarting: Promise<unknown> = Promise.resolve();

/*
 * A pressed tab left the window: the shell opens it in a window of its own that follows the pointer.
 * What is on screen reaches its files first, so that window reads what this one showed, and this
 * window goes on to the tab beside it, or to the start screen. Another tab leaves the window as it is,
 * and so does an edit that cannot be saved.
 */
export function tearOutTab(key: string, grab: WindowPoint, tabWidth: number, overrides: Partial<TearOutDeps> = {}): Promise<boolean> {
    const started = startTearOut(key, grab, tabWidth, { ...REAL_MOVE, shell: desktop(), ...overrides });
    dragStarting = started.catch(() => undefined);
    return started;
}

export type TearOutDeps = Omit<MoveDeps, 'shell'> & { shell: Pick<DesktopBridge, 'tabDrag'> | null };

async function startTearOut(key: string, grab: WindowPoint, tabWidth: number, deps: TearOutDeps): Promise<boolean> {
    const drag = deps.shell?.tabDrag;
    if (!drag) {
        return false;
    }
    const departure = deps.departing();
    const next = departure?.key === key ? tabAfterClosing(key) : null;
    // The tab leaves the strip at once, before anything waits, and comes back only if it cannot go.
    const before = useWindowTabs.getState().tabs;
    detachWindowTab(key);
    const give = (): Promise<boolean> => drag('start', key, grab, false, tabWidth).catch(() => false);
    // Text of a tab in the back is as much in memory here alone as that of the one on screen.
    const torn = departure?.key === key ? await handOver(departure, next, deps, give) : (await unkeptTextMayGo(key)) && (await give());
    if (!torn) {
        restoreWindowTabs(before);
    }
    return torn;
}

interface WindowDragDeps extends Pick<TearOutDeps, 'shell' | 'departing'> {
    save(departure: Departure): Promise<void>;
}

const REAL_DRAG: WindowDragDeps = {
    shell: null,
    departing,
    save: ({ workspace }) => workspace.connection.projects.saveForLeaving()
};

/* Saves the project of the dragged tab and then runs `go`, before anything can be edited again. False when the window does not show that project, or cannot save it. */
async function savedThen(key: string, deps: WindowDragDeps, go: () => Promise<boolean>): Promise<boolean> {
    const departure = deps.departing();

    if (departure?.key !== key) {
        return false;
    }

    const { leaveUnasked, saidLeft } = await loadLeave();

    return saidLeft(
        await leaveUnasked(departure, async () => {
            await deps.save(departure);

            return go();
        })
    );
}

/*
 * The window follows the pointer by its only tab. Another window it passes over takes the project from its files at once,
 * and this one closes when the press lets go there, so an edit that cannot be saved keeps the window where it is.
 */
export function startWindowDrag(key: string, grab: WindowPoint, overrides: Partial<WindowDragDeps> = {}): Promise<boolean> {
    const deps = { ...REAL_DRAG, shell: desktop(), ...overrides };
    const drag = deps.shell?.tabDrag;
    const started = drag === undefined ? Promise.resolve(false) : savedThen(key, deps, () => drag('start', key, grab, true));
    dragStarting = started.catch(() => undefined);
    return started;
}

/*
 * The press let go. Over another window the project goes there and this window closes, so what is on screen reaches its
 * files first, and an edit that cannot be saved takes the project back out of that window.
 */
export async function endTabDrag(key: string, whole: boolean, overrides: Partial<WindowDragDeps> = {}): Promise<void> {
    const deps = { ...REAL_DRAG, shell: desktop(), ...overrides };

    if ((await dragStarting) === false) {
        return;
    }

    const finish = async (phase: 'end' | 'cancel'): Promise<true> => {
        await fireAndForget('desktop', deps.shell?.tabDrag?.(phase, key, { x: 0, y: 0 }, whole));

        return true;
    };

    if (!whole) {
        await finish('end');
    } else if (!(await savedThen(key, deps, () => finish('end')))) {
        await finish('cancel');
    }
}
