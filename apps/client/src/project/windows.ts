import { isApplePlatform } from '@adecore/ui';
import type { ProjectSummary } from '@ruimte/contracts';
import { closeListedProjectLocally } from '@/clients/project/list';
import { desktop, type DesktopBridge, type WindowPoint } from '@/desktop/bridge';
import type { AuxWindowsOf } from '@/project/leave';
import { confirmLeavingConflict } from '@/project/leave-conflict';
import { closeProject, isOpenHere, openProject } from '@/project/open';
import { detachWindowTab, dropWindowTab, isOnlyTab, restoreWindowTabs, tabAfterClosing, useWindowTabs } from '@/project/window-tabs';
import { endpointKey, splitKey } from '@/state/keys';
import { currentProjectKey, DROPS_NOTHING, type LeaveAnswer } from '@/state/project';
import { useSettings } from '@/state/settings';
import { auxWindowId } from '@/state/window-target';
import { transportFor } from '@/transport';
import { fireAndForget } from '@/transport-api/transport';
import { leaveWorkspace, showStart } from '@/workspace/connections';
import { windowWorkspace } from '@/workspace/window';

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
async function closeShownProject(leaving: LeaveAnswer): Promise<void> {
    const closeWindow = desktop()?.closeWindowIfOthers;

    if (!closeWindow) {
        await closeProject(leaving);

        return;
    }

    const workspace = windowWorkspace();

    if (!workspace) {
        return;
    }

    await workspace.connection.projects.closeProject(leaving);

    if (!(await closeWindow().catch(() => false))) {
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
    let leaving: LeaveAnswer | null = DROPS_NOTHING;

    if (next !== null) {
        // With tabs the window moves to the tab beside it first, and the project closes once it is off screen.
        const { endpointId: nextEndpointId, id: nextProjectId } = splitKey(next);

        if ((await openProject(nextEndpointId, nextProjectId)) !== 'done' || isOpenHere(endpointId, summary.projectId)) {
            return false;
        }
    } else if (isOpenHere(endpointId, summary.projectId)) {
        leaving = await (await loadLeave()).readyToLeave({ takesText: true });
    }

    if (leaving === null || !(await aux.leave())) {
        return false;
    }

    if (isOpenHere(endpointId, summary.projectId)) {
        // The switcher gives each project the whole window.
        const tabs = useSettings.getState().projectNavigation === 'tabs';

        try {
            await (!tabs || isOnlyTab(key) ? closeShownProject(leaving) : closeProject(leaving));
        } catch (e) {
            (await loadLeave()).sayNotSaved(leaving, e);

            return false;
        }

        return true;
    }

    const transport = transportFor(endpointId);

    if (transport?.status === 'open') {
        await fireAndForget('project.close', transport.request('project.close', { projectId: summary.projectId }));
    }

    // This client can close its copy even while the machine is offline.
    closeListedProjectLocally(endpointId, summary);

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
    hasProject(): boolean;
    confirm(): Promise<LeaveAnswer | null>;
    save(leaving: LeaveAnswer): Promise<void>;
    leave(leaving: LeaveAnswer): Promise<void>;
    toStart(): void;
    shownKey(): string | null;
    /* False when the window did not get there, and still shows what it showed. */
    showTab(key: string, leaving: LeaveAnswer): Promise<boolean>;
}

const REAL_MOVE: MoveDeps = {
    shell: null,
    hasProject: () => windowWorkspace() !== null,
    confirm: confirmLeavingConflict,
    save: async (leaving) => (await loadLeave()).saveWorkspace(leaving),
    leave: leaveWorkspace,
    toStart: showStart,
    shownKey: currentProjectKey,
    showTab: async (key, leaving) => {
        const { endpointId, id } = splitKey(key);

        return (await openProject(endpointId, id, leaving)) === 'done';
    }
};

/*
 * The shell gave the project to another window, so this one goes on to `next` or the start screen. False when an edit made
 * while the shell did so cannot be saved: the project stays on screen here too, rather than taking that edit along.
 */
async function letGoOfMoved(next: string | null, leaving: LeaveAnswer, deps: Pick<MoveDeps, 'leave' | 'toStart' | 'showTab'>): Promise<boolean> {
    if (next !== null) {
        return deps.showTab(next, leaving);
    }

    try {
        await deps.leave(leaving);
    } catch (e) {
        (await loadLeave()).sayNotSaved(leaving, e);

        return false;
    }

    deps.toStart();

    return true;
}

/*
 * To Home, with the project left as it is: it stays open on its machine and in the menu, and its sessions go on.
 * False when there is no project to leave, when a person stays for a conflict nobody settled, and when an edit could
 * not be saved, which would be gone with the workspace.
 */
export async function goHome(): Promise<boolean> {
    if (windowWorkspace() === null || auxWindowId() !== null) {
        return false;
    }

    const { leaveForStart, sayNotSaved } = await loadLeave();
    const outcome = await leaveForStart();

    if (typeof outcome === 'object') {
        sayNotSaved(outcome.leaving, outcome.unsaved);
    }

    return outcome === 'left';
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
    if (!move || !deps.hasProject()) {
        return false;
    }
    const leaving = await (await loadLeave()).readyToLeave({ ...deps, takesText: true });
    if (leaving === null) {
        return false;
    }
    const key = deps.shownKey();
    const next = key === null ? null : tabAfterClosing(key);
    const before = useWindowTabs.getState().tabs;
    if (!(await (at === undefined ? move() : move(at)))) {
        return false;
    }
    if (key !== null) {
        dropWindowTab(key);
    }
    if (!(await letGoOfMoved(next, leaving, deps))) {
        restoreWindowTabs(before);
        return false;
    }
    return true;
}

/*
 * A tab dragged out of the window, into a window of its own at `at`, for a shell that cannot follow
 * the pointer. The tab on screen moves with what it shows; another tab opens there and leaves this
 * window, or raises the window that has it.
 */
export async function tearOffTab(key: string, at: WindowPoint): Promise<void> {
    if (REAL_MOVE.shownKey() === key) {
        await moveToNewWindow({ at });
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
    const shown = deps.shownKey() === key;
    const next = shown ? tabAfterClosing(key) : null;
    // The tab leaves the strip at once, before anything waits, and comes back only if it cannot go.
    const before = useWindowTabs.getState().tabs;
    detachWindowTab(key);
    const leaving = shown ? await (await loadLeave()).readyToLeave({ ...deps, takesText: true }) : DROPS_NOTHING;
    if (leaving === null) {
        restoreWindowTabs(before);
        return false;
    }
    if (!(await drag('start', key, grab, false, tabWidth).catch(() => false))) {
        restoreWindowTabs(before);
        return false;
    }
    // The other window has the project by now and follows the pointer, whatever keeps this one from letting go.
    if (shown && !(await letGoOfMoved(next, leaving, deps))) {
        restoreWindowTabs(before);
    }
    return true;
}

/*
 * The window follows the pointer by its only tab. Another window it passes over takes the project from its files at once,
 * and this one closes when the press lets go there, so an edit that cannot be saved keeps the window where it is.
 */
export function startWindowDrag(key: string, grab: WindowPoint, overrides: Partial<Pick<TearOutDeps, 'shell' | 'save'>> = {}): Promise<boolean> {
    const { shell, save } = { ...REAL_MOVE, shell: desktop(), ...overrides };
    const drag = shell?.tabDrag;
    const start = async (): Promise<boolean> => drag !== undefined && (await (await loadLeave()).savedUnasked(save)) && drag('start', key, grab, true);
    const started = start();
    dragStarting = started.catch(() => undefined);
    return started;
}

/*
 * The press let go. Over another window the project goes there and this window closes, so what is on screen reaches its
 * files first, and an edit that cannot be saved takes the project back out of that window.
 */
export async function endTabDrag(key: string, whole: boolean, overrides: Partial<Pick<TearOutDeps, 'shell' | 'save'>> = {}): Promise<void> {
    const { shell, save } = { ...REAL_MOVE, shell: desktop(), ...overrides };

    if ((await dragStarting) === false) {
        return;
    }

    const phase = whole && !(await (await loadLeave()).savedUnasked(save)) ? 'cancel' : 'end';
    await fireAndForget('desktop', shell?.tabDrag?.(phase, key, { x: 0, y: 0 }, whole));
}
