import { isApplePlatform } from '@adecore/ui';
import type { ProjectSummary } from '@ruimte/contracts';
import i18next from 'i18next';
import { closeListedProjectLocally } from '@/clients/project/list';
import { desktop, type DesktopBridge, type WindowPoint } from '@/desktop/bridge';
import { confirmLeavingConflict } from '@/project/leave-conflict';
import { closeProject, isOpenHere, openProject } from '@/project/open';
import { filesToLose, letTextGo, requestClose } from '@/project/window-closing';
import { detachWindowTab, dropWindowTab, isOnlyTab, restoreWindowTabs, tabAfterClosing, useWindowTabs } from '@/project/window-tabs';
import { useDocument } from '@/state/document';
import { endpointKey, splitKey } from '@/state/keys';
import { currentProjectKey, DROPS_NOTHING, type LeaveAnswer, useProject } from '@/state/project';
import { useSettings } from '@/state/settings';
import { toastFailure } from '@/state/toasts';
import { auxWindowId } from '@/state/window-target';
import { transportFor } from '@/transport';
import { fireAndForget, orNull } from '@/transport-api/transport';
import { leaveWorkspace, showStart } from '@/workspace/connections';
import { windowWorkspace } from '@/workspace/window';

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
async function closeShownProject(leaving?: LeaveAnswer): Promise<void> {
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

    if (!(await requestClose(closeWindow).catch(() => false))) {
        showStart();
    }
}

/*
 * The daemon can close a background project without switching the window to it. Answers false when the
 * project stays open: the person kept an open conflict or unsaved text, or the tab beside it did not open. `letGo`
 * runs once nothing can keep it open any more, before the machine hears of the close, and again when the project
 * came back on screen by then.
 */
export async function closeProjectOn(endpointId: string, summary: ProjectSummary, letGo: () => Promise<void>): Promise<boolean> {
    const key = endpointKey(endpointId, summary.projectId);
    const next = isOpenHere(endpointId, summary.projectId) ? tabAfterClosing(key) : null;

    if (next !== null) {
        // With tabs the window moves to the tab beside it first, and the project closes once it is off screen.
        const { endpointId: nextEndpointId, id: nextProjectId } = splitKey(next);

        if ((await openProject(nextEndpointId, nextProjectId)) !== 'done' || isOpenHere(endpointId, summary.projectId)) {
            return false;
        }
    } else if (isOpenHere(endpointId, summary.projectId)) {
        const answer = await confirmLeavingConflict();

        if (answer === null) {
            return false;
        }

        const close = async (): Promise<boolean> => {
            await letGo();

            // The person can go on to another project while the text is saved, and then only this one closes.
            if (!isOpenHere(endpointId, summary.projectId)) {
                return closeInBackground(endpointId, summary);
            }

            // The switcher gives each project the whole window.
            const tabs = useSettings.getState().projectNavigation === 'tabs';
            await (!tabs || isOnlyTab(key) ? closeShownProject(answer) : closeProject(answer));

            return true;
        };

        // The window goes with its last project, unless it is the last one.
        return (await orNull('desktop', desktop()?.hasOtherWindows?.())) === true
            ? letTextGo(key, close, () => !isOpenHere(endpointId, summary.projectId))
            : close();
    }

    await letGo();

    // The person can pick it again meanwhile, and then it closes as the project on screen.
    return isOpenHere(endpointId, summary.projectId) ? closeProjectOn(endpointId, summary, letGo) : closeInBackground(endpointId, summary);
}

async function closeInBackground(endpointId: string, summary: ProjectSummary): Promise<boolean> {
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
    /* Saves what is on screen, and throws when that did not work. */
    save(leaving: LeaveAnswer): Promise<void>;
    leave(leaving: LeaveAnswer): Promise<void>;
    toStart(): void;
    shownKey(): string | null;
    showTab(key: string, leaving: LeaveAnswer): Promise<void>;
}

async function saveWorkspace(leaving: LeaveAnswer): Promise<void> {
    const workspace = windowWorkspace();
    if (!workspace) {
        return;
    }
    const { drawings, diagrams, projects } = workspace.connection;
    // A view still waiting on its undo goes for good, as on every way out, and before the save so a refusal is heard here.
    useDocument.getState().purgeTrash();
    await Promise.all([drawings.flushOrRefuse(), diagrams.flushOrRefuse()]);
    // The edits of a conflict the person chose to leave behind cannot be written, and the new window reads the file as it is.
    if (useProject.getState().conflict === null || !leaving.dropsConflict()) {
        await projects.flush();
    }
}

/* Says why the project is still here, unless a conflict nobody was asked about yet says so in its own dialog. */
function sayNotSaved(leaving: LeaveAnswer, e: unknown): void {
    const { conflict, error } = useProject.getState();
    if (conflict === null || leaving.dropsConflict()) {
        toastFailure(i18next.t('project:error.projectNotSaved'), error === null ? e : new Error(error));
    }
}

/*
 * What is on screen reaches its files before another window reads them, and this one stays live until the shell took the
 * project. Null when the project has to stay: the person kept its conflict, or it could not be saved.
 */
async function savedForMove(deps: Omit<MoveDeps, 'shell'>): Promise<LeaveAnswer | null> {
    const key = deps.shownKey();
    const leaving = await deps.confirm();
    if (leaving === null) {
        return null;
    }
    try {
        await deps.save(leaving);
    } catch (e) {
        sayNotSaved(leaving, e);
        return null;
    }
    // A project picked meanwhile is not the one to move.
    return deps.shownKey() === key ? leaving : null;
}

/* After the shell took the project: on to the tab beside it, or to the start screen. */
async function goOn(next: string | null, leaving: LeaveAnswer, deps: Omit<MoveDeps, 'shell'>): Promise<void> {
    if (next !== null) {
        await fireAndForget('deps.showTab', deps.showTab(next, leaving));
        return;
    }
    await fireAndForget('deps.leave', deps.leave(leaving));
    deps.toStart();
}

async function flushWorkspace(): Promise<void> {
    const workspace = windowWorkspace();
    if (!workspace) {
        return;
    }
    const { drawings, diagrams, projects } = workspace.connection;
    await Promise.all([drawings.flushOrRefuse(), diagrams.flushOrRefuse()]);
    await projects.flush();
}

const REAL_MOVE: MoveDeps = {
    shell: null,
    hasProject: () => windowWorkspace() !== null,
    confirm: confirmLeavingConflict,
    save: saveWorkspace,
    leave: leaveWorkspace,
    toStart: showStart,
    shownKey: currentProjectKey,
    showTab: async (key, leaving) => {
        const { endpointId, id } = splitKey(key);
        await openProject(endpointId, id, leaving);
    }
};

/*
 * To Home, with the project left as it is: it stays open on its machine and in the menu, and its sessions go on.
 * False when there is no project to leave, when a person stays for a conflict nobody settled, and when an edit could
 * not be saved, which would be gone with the workspace.
 */
export async function goHome(): Promise<boolean> {
    const workspace = windowWorkspace();

    if (workspace === null || auxWindowId() !== null) {
        return false;
    }

    const leaving = await confirmLeavingConflict();

    if (leaving === null || windowWorkspace() !== workspace) {
        return false;
    }

    try {
        await leaveWorkspace(leaving);
    } catch (e) {
        sayNotSaved(leaving, e);

        return false;
    }

    if (windowWorkspace() !== workspace) {
        return false;
    }

    showStart();

    return true;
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
    const leaving = await savedForMove(deps);
    if (leaving === null) {
        return false;
    }
    const key = deps.shownKey();
    const next = key === null ? null : tabAfterClosing(key);
    if (!(await (at === undefined ? move() : move(at)))) {
        return false;
    }
    if (key !== null) {
        dropWindowTab(key);
    }
    await goOn(next, leaving, deps);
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
    const leaving = shown ? await savedForMove(deps) : null;
    if ((shown && leaving === null) || !(await drag('start', key, grab, false, tabWidth).catch(() => false))) {
        restoreWindowTabs(before);
        return false;
    }
    if (leaving !== null) {
        await goOn(next, leaving, deps);
    }
    return true;
}

export function startWindowDrag(key: string, grab: WindowPoint): Promise<boolean> {
    const started = desktop()?.tabDrag?.('start', key, grab, true) ?? Promise.resolve(false);
    dragStarting = started.catch(() => undefined);
    return started;
}

/*
 * The press let go. Over another window the project goes there and this window closes, so what is on screen reaches its
 * files first. An edit that cannot be saved, or text that is kept nowhere, keeps the project here.
 */
export async function endTabDrag(key: string, whole: boolean): Promise<void> {
    await dragStarting;
    const drag = desktop()?.tabDrag;

    if (whole) {
        // The window stops where it was let go while the saves below take their time.
        void fireAndForget('desktop', drag?.('release', key, { x: 0, y: 0 }, whole));

        const cancel = async (): Promise<boolean> => (await orNull('desktop', drag?.('cancel', key, { x: 0, y: 0 }, whole))) === true;

        try {
            await flushWorkspace();
        } catch (e) {
            if (await cancel()) {
                sayNotSaved(DROPS_NOTHING, e);
            }

            return;
        }

        const files = await filesToLose();

        if (files.length > 0) {
            if (await cancel()) {
                const reason = i18next.t('project:error.textLost', { count: files.length, file: files[0] });
                toastFailure(i18next.t('project:error.projectNotMoved'), new Error(reason));
            }

            return;
        }
    }

    await fireAndForget('desktop', drag?.('end', key, { x: 0, y: 0 }, whole));
}
