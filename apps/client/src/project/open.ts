import type { ProjectSummary } from '@ruimte/contracts';
import i18next from 'i18next';
import { useStore } from 'zustand';
import { dropClientLocal } from '@/clients/project/client-local';
import { readLastProject } from '@/clients/project/last-project';
import { listProjects } from '@/clients/project/list';
import { closingCount, type ClosingAnswer } from '@/clients/project/project-sessions';
import { claimWindow } from '@/clients/project/window-claim';
import { desktop } from '@/desktop/bridge';
import type { AuxWindowsOf } from '@/project/leave';
import { confirmLeavingConflict } from '@/project/leave-conflict';
import { ProjectSwitch, type SwitchOutcome, type SwitchRun, type SwitchState, type SwitchTarget } from '@/project/project-switch';
import { showViewOnceThere } from '@/project/show-view-once';
import { LOCAL_ENDPOINT_ID, useEndpoints } from '@/state/endpoints';
import { endpointKey } from '@/state/keys';
import { hasLocalMachine, isRealMachine } from '@/state/local-machine';
import { forgetProjectPanels } from '@/state/panel-memory';
import { DROPS_NOTHING, type LeaveAnswer, useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { browserStorage, type KeyValueStorage } from '@/state/stored-json';
import { textDrafts } from '@/state/text-drafts';
import { projectTextMayGo } from '@/state/unsaved-close';
import { auxWindowId, pageWindowTarget, type WindowTarget } from '@/state/window-target';
import { transportFor } from '@/transport';
import { fireAndForget, orNull } from '@/transport-api/transport';
import { departing, enterWorkspace, holdWindowNext, leaveWorkspace, machineFor, showStart, workspaceIsLive, type OpenRequest } from '@/workspace/connections';
import { ensureMachine } from '@/workspace/reach';
import { useWindow, windowWorkspace } from '@/workspace/window';

export type SwitchPlan =
    | { kind: 'project'; endpointId: string; projectId: string }
    | { kind: 'folder'; endpointId: string; folder: string; createFolder: boolean };

export interface Whereabouts {
    endpointId: string;
    projectId: string;
}

/* The pieces a test stands in for; every call site in the app passes none of them. */
export interface SwitchDeps {
    ensure(endpointId: string, signal: AbortSignal): Promise<string>;
    current(): Whereabouts | null;
    /* False once `current` was left, which still draws it but saves nothing of it any more. */
    live(): boolean;
    /* Gives the window to this switch while it lets go of the project, once an exit under way ended (`holdWindowNext`). */
    hold(): Promise<() => void>;
    leave(leaving?: LeaveAnswer): Promise<void>;
    enter(endpointId: string, request: OpenRequest): Promise<void>;
    toStart(): void;
    /* Asks the shell for this window to show a project (`claimWindow`); false while another window has it, or this one deletes it. */
    claim(project: Whereabouts | null): Promise<boolean>;
}

/* The projects this window is deleting, which it does not open again: what is typed there would go with them unsaved. */
const deletions = new Set<string>();

const REAL_DEPS: SwitchDeps = {
    ensure: ensureMachine,
    current: () => {
        const { current, currentEndpointId } = useProject.getState();
        return windowWorkspace() && current && currentEndpointId ? { endpointId: currentEndpointId, projectId: current.projectId } : null;
    },
    live: workspaceIsLive,
    hold: holdWindowNext,
    leave: leaveWorkspace,
    enter: enterWorkspace,
    toStart: showStart,
    claim: async (project) => !(project !== null && deletions.has(endpointKey(project.endpointId, project.projectId))) && claimWindow(project)
};

function requestOf(plan: SwitchPlan): OpenRequest {
    switch (plan.kind) {
        case 'project':
            return { projectId: plan.projectId };
        case 'folder':
            return { folder: plan.folder, createFolder: plan.createFolder };
    }
}

/*
 * The steps of one switch. The machine is reached before anything moves; one that does not answer
 * leaves the window where it was. Then the shell is asked for the project, which is in one window
 * at a time: when another window has it, that one comes to the front. Then the open project is left
 * and the next one is built in a workspace of its own. A run remembers what it left and what it
 * entered, so going back undoes exactly that. A project an earlier run left and could not replace is
 * still on screen without its clients: picking it opens it again, and so does going back. `leaving` is
 * what the person answered about the open project, and it is read only once that project is left. The
 * window is this switch's from the claim until the open project is let go of. From there nothing of it
 * can be edited or lost, so a later pick may take over while the next project opens.
 */
export function switchRun(plan: SwitchPlan, deps: SwitchDeps = REAL_DEPS, leaving: LeaveAnswer = DROPS_NOTHING): SwitchRun {
    let left: Whereabouts | null = null;
    let entered = false;
    /* What the window showed when it asked the shell for the next project, which going back asks for again. */
    let claimedOver: { here: Whereabouts | null } | null = null;

    /* Claims the next project and lets go of the open one, unless the switch has no more to do, or another window has the next one. */
    const letGo = async (id: string, signal: AbortSignal): Promise<'left' | 'over' | 'taken'> => {
        const release = await deps.hold();
        try {
            const here = deps.current();
            if (signal.aborted || (plan.kind === 'project' && here?.endpointId === id && here.projectId === plan.projectId && deps.live())) {
                return 'over';
            }
            if (plan.kind === 'project') {
                if (!(await deps.claim({ endpointId: id, projectId: plan.projectId }))) {
                    return 'taken';
                }
                claimedOver = { here };
                if (signal.aborted) {
                    return 'over';
                }
            }
            if (here) {
                try {
                    await deps.leave(leaving);
                } catch (e) {
                    // The window stays with this project, so the shell hears that before the project can be moved.
                    if (claimedOver !== null) {
                        await deps.claim(here);
                    }
                    throw e;
                }
                left = here;
            }
            return signal.aborted ? 'over' : 'left';
        } finally {
            release();
        }
    };

    const back = async (): Promise<void> => {
        if (entered) {
            const release = await deps.hold();
            await deps.leave().finally(release);
        }
        const before = left ?? (entered || deps.live() ? null : deps.current());
        if (before === null) {
            if (entered) {
                deps.toStart();
            } else if (claimedOver !== null) {
                await deps.claim(claimedOver.here);
            }
            return;
        }
        try {
            // Another window may have taken the project up while this one was on its way elsewhere.
            if (!(await deps.claim(before))) {
                deps.toStart();
                return;
            }
            await deps.ensure(before.endpointId, new AbortController().signal);
            await deps.enter(before.endpointId, { projectId: before.projectId });
        } catch {
            // The project that was open cannot come back, and a window never shows a workspace without one.
            deps.toStart();
        }
    };

    return {
        async steps({ signal, opening }) {
            const id = await deps.ensure(plan.endpointId, signal);
            if (signal.aborted) {
                return;
            }
            opening();
            const went = await letGo(id, signal);
            // A run that is replaced or going back leaves this to what stopped it.
            if (went === 'taken' && !signal.aborted) {
                await back();
            }
            if (went !== 'left') {
                return;
            }
            await deps.enter(id, requestOf(plan));
            entered = true;
            // A folder names its project only once it is open, and that project may be another window's.
            const opened = plan.kind === 'folder' ? deps.current() : null;
            if (opened !== null && !(await deps.claim(opened))) {
                await back();
                entered = false;
                left = null;
            }
        },
        back
    };
}

export const projectSwitch = new ProjectSwitch();

export function useProjectSwitch<T>(selector: (state: SwitchState) => T): T {
    return useStore(projectSwitch.store, selector);
}

function targetOf(plan: SwitchPlan): SwitchTarget {
    return {
        endpointId: plan.endpointId,
        summary:
            plan.kind === 'project'
                ? (useProjectList.getState().projects.find((row) => row.endpointId === plan.endpointId && row.summary.projectId === plan.projectId)?.summary ??
                  null)
                : null,
        folder: plan.kind === 'folder' ? plan.folder : null
    };
}

async function begin(plan: SwitchPlan): Promise<SwitchOutcome> {
    const stays = plan.kind === 'project' && isOpenHere(plan.endpointId, plan.projectId);
    // Nobody is asked about a project that is on its way out or gone already, whose exit asked everything.
    const leaving = stays || useWindow.getState().frozen ? DROPS_NOTHING : await confirmLeavingConflict();
    if (leaving === null) {
        return 'cancelled';
    }
    return projectSwitch.start(targetOf(plan), () => switchRun(plan, REAL_DEPS, leaving));
}

/*
 * Opens a project on the machine it belongs to. The only way in: a project id means nothing without
 * the daemon that minted it, so picking one out of the union is also picking a machine.
 */
export function openProject(endpointId: string, projectId: string): Promise<SwitchOutcome> {
    return begin({ kind: 'project', endpointId, projectId });
}

/*
 * The folder twin of `openProject`: a folder is a path on one machine, so opening one found while
 * browsing another daemon moves the window there. `createFolder` is browse mode's offer to make a
 * path that is not there, and the daemon makes the whole missing chain.
 */
export function openFolderOn(endpointId: string, folder: string, createFolder = false): Promise<SwitchOutcome> {
    return begin({ kind: 'folder', endpointId, folder, createFolder });
}

/*
 * Puts the open project away and goes back to the start screen, with the unsaved edits of an open
 * conflict dropped only as far as `leaving` covers it. The machine ends its sessions only once no other
 * client has it open.
 */
export async function closeProject(leaving?: LeaveAnswer): Promise<void> {
    const workspace = windowWorkspace();
    if (!workspace) {
        return;
    }
    await workspace.connection.projects.closeProject(leaving);
    showStart();
}

/* Takes a closed project off the screen when it was let go of before and only still drawn. */
export function dropDrawn(endpointId: string, projectId: string): void {
    if (isOpenHere(endpointId, projectId) && !workspaceIsLive()) {
        showStart();
    }
}

export function isOpenHere(endpointId: string, projectId: string): boolean {
    const { current, currentEndpointId } = useProject.getState();
    return windowWorkspace() !== null && current?.projectId === projectId && currentEndpointId === endpointId;
}

/*
 * Runs `show` in the project that holds a view. The window switches to that project itself, and hands
 * the view on to the shell when the claim found the project in another window, which then comes to the front.
 */
export async function showInProject(endpointId: string, projectId: string, viewId: string, show: () => void): Promise<void> {
    if (isOpenHere(endpointId, projectId) && workspaceIsLive()) {
        show();
        return;
    }

    // An auxiliary window never leaves its project.
    if (auxWindowId() === null) {
        const outcome = await openProject(endpointId, projectId);

        if (outcome !== 'done') {
            return;
        }

        if (isOpenHere(endpointId, projectId)) {
            show();
            return;
        }
    }

    desktop()?.openWindow?.(endpointKey(endpointId, projectId), viewId);
}

/*
 * What closing would do, asked of the machine the project lives on. A machine that cannot be
 * reached answers nothing, and closing it there is this client letting go and no more. One that is
 * reached but did not answer still ends what runs, so that counts as an answer.
 */
export async function closingProject(endpointId: string, summary: ProjectSummary, local: number | null): Promise<ClosingAnswer | null> {
    const transport = transportFor(endpointId);
    if (transport?.status !== 'open') {
        return null;
    }
    const closing = await orNull('project.closing', transport.request('project.closing', { projectId: summary.projectId }));
    if (closing !== null) {
        return closingCount(closing, local);
    }

    return transport.status === 'open' ? { sessions: local, otherClients: 0 } : null;
}

/*
 * Deletes a project from its machine. Agreeing to the deletion says nothing about edits that were never saved, so
 * those are saved first and asked about where they cannot be. Answers false when the person kept the project for them, or
 * picked it just before and it is still opening.
 */
export async function deleteProject(endpointId: string, projectId: string, removeFiles: boolean, aux?: AuxWindowsOf): Promise<boolean> {
    const key = endpointKey(endpointId, projectId);
    const { state } = projectSwitch;
    const opening = projectSwitch.busy && state.kind !== 'idle' && state.target.endpointId === endpointId && state.target.summary?.projectId === projectId;
    if (opening || deletions.has(key)) {
        return false;
    }
    deletions.add(key);
    try {
        return await deleteUnopened(endpointId, projectId, removeFiles, aux);
    } finally {
        deletions.delete(key);
    }
}

/* The deletion itself, during which this window does not open the project. */
async function deleteUnopened(endpointId: string, projectId: string, removeFiles: boolean, aux?: AuxWindowsOf): Promise<boolean> {
    const machine = machineFor(endpointId);
    if (!machine) {
        throw new Error(i18next.t('project:error.machineGone'));
    }
    // What the person let go of, so an auxiliary window that keeps the same text on its way out raises no second question.
    const dropped = new Map<string, string>();
    if ((await aux?.save()) === false || !(await projectTextMayGo(endpointId, projectId, dropped))) {
        return false;
    }
    const departure = isOpenHere(endpointId, projectId) && workspaceIsLive() ? departing() : null;
    const left = departure === null ? aux?.leave() : (await import('@/project/leave')).closeAsked(departure, {}, aux, closeProject);
    if ((await left) === false) {
        return false;
    }
    // Text typed or kept while the project closed is no part of what the person answered about.
    if (!(await projectTextMayGo(endpointId, projectId, dropped))) {
        return false;
    }
    await machine.transport.request('project.delete', { projectId, removeFiles });
    dropDrawn(endpointId, projectId);
    // After the close, which wrote this client's copy on its way out.
    dropClientLocal(browserStorage(), endpointId, projectId);
    textDrafts.forgetProject(endpointId, projectId);
    forgetProjectPanels(endpointId, projectId);
    await fireAndForget('listProjects', listProjects(endpointId));
    return true;
}

function untilSeen(): Promise<void> {
    const seen = () => document.hasFocus() || document.visibilityState === 'visible';
    if (seen()) {
        return Promise.resolve();
    }
    return new Promise((resolve) => {
        const wake = () => {
            if (!seen()) {
                return;
            }
            window.removeEventListener('focus', wake);
            document.removeEventListener('visibilitychange', wake);
            resolve();
        };
        window.addEventListener('focus', wake);
        document.addEventListener('visibilitychange', wake);
    });
}

/*
 * The first thing a window opens, through the same switch as any other, so a machine that takes a
 * while reads as waiting and one that does not answer says why. A window the shell opened on a
 * project opens that one, and one it opened on the start screen stays there. A bare address is the
 * cold start: the last project the window had open. Anything else (nothing remembered, a machine
 * this client no longer knows, the idle row of the web client) is the start screen straight away.
 * A window the last session had on a project of this computer, in an app that now runs no machine,
 * closes while another window stands, and else stays as a start screen.
 */
export async function bootWindow(
    storage: KeyValueStorage | null = browserStorage(),
    open: (endpointId: string, projectId: string) => Promise<SwitchOutcome> = openProject,
    local = hasLocalMachine(),
    target: WindowTarget = pageWindowTarget(),
    seen: () => Promise<void> = untilSeen,
    leave: () => Promise<boolean> = () => desktop()?.closeWindowIfOthers?.() ?? Promise.resolve(false)
): Promise<SwitchOutcome | null> {
    const wanted = target.kind === 'project' ? target : target.kind === 'last' ? readLastProject(storage) : null;
    const known =
        wanted !== null && isRealMachine(wanted.endpointId, local) && useEndpoints.getState().endpoints.some((endpoint) => endpoint.id === wanted.endpointId);
    try {
        if (target.kind === 'project' && target.endpointId === LOCAL_ENDPOINT_ID && !local) {
            await leave().catch(() => false);
            return null;
        }
        if (!known) {
            return null;
        }
        // Every window of the last session comes back, but only the ones on screen start their terminals and agents.
        if (target.kind === 'project' && target.dormant === true) {
            useWindow.getState().setDormant({ endpointId: wanted.endpointId, projectId: wanted.projectId });
            await seen();
            useWindow.getState().setDormant(null);
        }
        const outcome = await open(wanted.endpointId, wanted.projectId);
        if (outcome === 'done' && target.kind === 'project' && target.viewId !== undefined) {
            showViewOnceThere(target.viewId);
        }
        if (outcome === 'failed') {
            const state = projectSwitch.state;
            useWindow.getState().setBootFailure({
                endpointId: wanted.endpointId,
                projectId: wanted.projectId,
                reason: state.kind === 'failed' ? state.reason : i18next.t('project:error.openFailed')
            });
        }
        return outcome;
    } finally {
        useWindow.getState().setBooting(false);
    }
}
