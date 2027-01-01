import {
    deviceMatches,
    deviceReferenceOf,
    isCanvasView,
    type DeviceInfo,
    type DeviceReference,
    type LaunchConfigEntry,
    type LaunchesDocument,
    type LaunchStartResult
} from '@ruimte/contracts';
import i18next from 'i18next';
import { OctagonX, Play, RotateCw, Square, type LucideIcon } from 'lucide-react';
import { createNodeAction, createViewAction } from '@/action-port/person-actions';
import type { Translate } from '@/i18n/translate';
import { chosenLaunch, EMPTY_DOCUMENT, launchViews, shownLaunches, worktreeRunKey, type LaunchView } from '@/launches/model';
import { originOf } from '@/launches/page-launch';
import { useLaunches, type LaunchOwner } from '@/launches/state';
import { shownViewIdsIn } from '@/layout/split';
import { revealNode } from '@/project/views';
import { hasActiveCanvas, useDocument } from '@/state/document';
import { endpointKey } from '@/state/keys';
import { launchApprovalPromptId } from '@/state/launch-approvals';
import { defaultProjectStore } from '@/state/project';
import { toastFailure, useToasts } from '@/state/toasts';
import { useUi } from '@/state/ui';
import { nodesOfView } from '@/state/view-nodes';
import { bringPromptToFront } from '@/surface/canvas/prompt-stack';
import { transportFor } from '@/transport';
import { machineAnswers } from '@/transport/features';

interface Target {
    endpointId: string;
    projectId: string;
    key: string;
}

/* Launches belong to the project on screen, on the machine it came from. One that names its owner acts
   only while that project is the one on screen, and does nothing once a person switched away. */
export function launchTarget(onScreen: LaunchOwner | null, owner?: LaunchOwner): Target | null {
    if (onScreen === null) {
        return null;
    }
    if (owner !== undefined && (owner.endpointId !== onScreen.endpointId || owner.projectId !== onScreen.projectId)) {
        return null;
    }
    return { ...onScreen, key: endpointKey(onScreen.endpointId, onScreen.projectId) };
}

export function projectOnScreen(): LaunchOwner | null {
    const { current, currentEndpointId } = defaultProjectStore.getState();
    return current === null || currentEndpointId === null ? null : { endpointId: currentEndpointId, projectId: current.projectId };
}

function target(owner?: LaunchOwner): Target | null {
    return launchTarget(projectOnScreen(), owner);
}

function linkedTarget(owner?: LaunchOwner): (Target & { link: NonNullable<ReturnType<typeof transportFor>> }) | null {
    const at = target(owner);
    const link = at === null ? null : transportFor(at.endpointId);
    return at === null || link === null ? null : { ...at, link };
}

/* A launch the machine has not named here yet goes by its id. */
export function nameOfLaunch({ endpointId, projectId }: LaunchOwner, launchId: string): string {
    const document = useLaunches.getState().documents[endpointKey(endpointId, projectId)] ?? EMPTY_DOCUMENT;

    return shownLaunches(document).find((launch) => launch.id === launchId)?.name ?? launchId;
}

interface StartOptions {
    restart?: boolean;
    /* A person said yes to what it runs, in the approval that asked. */
    approve?: boolean;
    /* Stop the launch that holds its port first. */
    replace?: boolean;
    /* The project it was asked from, for an ask that can outlive a switch of project. */
    owner?: LaunchOwner;
}

/* Whether a canvas of the project stands in this window, whose prompt stack shows the project's cards. */
function promptStackShown(): boolean {
    const { views, layout, maximized } = useDocument.getState();
    const shown = maximized !== null ? [maximized] : layout === null ? [] : shownViewIdsIn(layout);

    return views.some((view) => shown.includes(view.id) && isCanvasView(view));
}

/*
 * What a start came to that a person has to settle. The card of a held one comes to the front of the prompt stack, or
 * asks in the chip's dialog where no canvas shows it. Only a machine before the cards gets a yes that approves what runs now.
 */
export function followStart(
    owner: LaunchOwner,
    launchId: string,
    start: { restart: boolean; replace: boolean; approve: boolean; cards: boolean },
    result: LaunchStartResult,
    name = nameOfLaunch(owner, launchId)
): void {
    if (result.outcome === 'held' && start.cards && result.requestId === undefined) {
        // The machine has cards but raised none: approving what runs now without one would skip what a card binds a yes to.
        useToasts.getState().show({
            kind: 'error',
            title: i18next.t('launches:approval.noCard', { name }),
            description: i18next.t('launches:approval.noCardDescription')
        });

        return;
    }

    if (target(owner) === null) {
        // Another project is on screen, where the question about the port could not act; a card waits in its own.
        if (result.outcome === 'busy' && result.busy !== undefined) {
            useToasts.getState().show({
                kind: 'error',
                title: i18next.t('launches:startFailed', { name }),
                description: i18next.t('launches:busy.elsewhere', { port: result.busy.port })
            });
        }

        return;
    }

    const { setAsk } = useLaunches.getState();

    if (result.outcome === 'busy' && result.busy !== undefined) {
        // Stopping the holder sends the start again, with the yes a machine before the cards needs once more.
        setAsk({ kind: 'busy', owner, launchId, restart: start.restart, busy: result.busy, approve: start.approve });

        return;
    }

    if (result.outcome !== 'held' || result.held === undefined) {
        return;
    }

    if (!start.cards || result.requestId === undefined) {
        setAsk({ kind: 'held', owner, launchId, restart: start.restart, held: result.held, replace: start.replace });
    } else if (promptStackShown()) {
        bringPromptToFront(launchApprovalPromptId(result.requestId));
    } else {
        setAsk({ kind: 'card', owner, launchId, requestId: result.requestId, held: result.held });
    }
}

/* Starts a launch, or starts it again, and says whether it did; what it has to ask a person first comes back as a card or the store's `ask`. */
export async function startLaunch(launchId: string, options: StartOptions = {}): Promise<boolean> {
    const at = linkedTarget(options.owner);
    if (at === null) {
        return false;
    }
    // The chip shows the launch a person used last.
    chooseLaunch(launchId);
    const restart = options.restart === true;
    const payload = { projectId: at.projectId, launchId, approve: options.approve, replace: options.replace };
    try {
        const result = await at.link.request(restart ? 'launch.restart' : 'launch.start', payload);
        const owner = { endpointId: at.endpointId, projectId: at.projectId };
        const cards = machineAnswers(at.link.connection, 'launch.approve');
        followStart(owner, launchId, { restart, replace: options.replace === true, approve: options.approve === true, cards }, result);

        return result.outcome === 'started';
    } catch (e) {
        toastFailure(i18next.t('launches:startFailed', { name: nameOfLaunch(at, launchId) }), e);

        return false;
    }
}

/* A start after a yes on a card that failed: the approval stands, and the person reads why nothing runs. */
export function startAfterApprovalFailed(name: string, reason: string): void {
    useToasts.getState().show({ kind: 'error', title: i18next.t('launches:startFailed', { name }), description: reason });
}

/* Without a worktree it stops what runs in the project folder. */
export async function stopLaunch(launchId: string, force = false, worktree?: string): Promise<void> {
    const at = linkedTarget();
    if (at === null) {
        return;
    }
    try {
        await at.link.request('launch.stop', { projectId: at.projectId, launchId, force, ...(worktree === undefined ? {} : { worktree }) });
    } catch (e) {
        toastFailure(i18next.t('launches:stopFailed', { name: nameOfLaunch(at, launchId) }), e);
    }
}

/* Every launch of the project that runs; a group stops through its members. */
export function stopAllLaunches(): void {
    const at = target();
    if (at === null) {
        return;
    }
    const { statuses, worktreeRuns } = useLaunches.getState();
    for (const status of Object.values(statuses[at.key] ?? {})) {
        if (status.state !== 'exited') {
            void stopLaunch(status.launchId);
        }
    }
    for (const status of Object.values(worktreeRuns[at.key] ?? {})) {
        if (status.state !== 'exited') {
            void stopLaunch(status.launchId, false, status.worktree);
        }
    }
}

async function chooseWorktreeTask(
    request: 'launches.afterSettle' | 'launch.beforeStart',
    failedKey: 'launches:afterSettle.failed' | 'launches:beforeStart.failed',
    launchId: string | null
): Promise<void> {
    const at = linkedTarget();

    if (at === null) {
        return;
    }

    try {
        await at.link.request(request, { projectId: at.projectId, launchId });
    } catch (e) {
        toastFailure(i18next.t(failedKey), e);
    }
}

/* A person's choice of the task to run after a worktree chat settles, or of none; choosing one approves it for worktrees. */
export function chooseAfterSettle(launchId: string | null): Promise<void> {
    return chooseWorktreeTask('launches.afterSettle', 'launches:afterSettle.failed', launchId);
}

/* The same choice for the task that prepares a new worktree before the first chat in it starts. */
export function chooseBeforeStart(launchId: string | null): Promise<void> {
    return chooseWorktreeTask('launch.beforeStart', 'launches:beforeStart.failed', launchId);
}

/* A person's yes to a launch in the project's worktrees, where an agent may start it from then on. */
export async function approveForWorktrees(launchId: string): Promise<void> {
    const at = linkedTarget();

    if (at === null) {
        return;
    }

    try {
        await at.link.request('launch.approveWorktrees', { projectId: at.projectId, launchId });
    } catch (e) {
        toastFailure(i18next.t('launches:worktrees.failed', { name: nameOfLaunch(at, launchId) }), e);
    }
}

/* Whether the machine of the project on screen prepares new worktrees, which an older one does not. */
export function offersBeforeStart(): boolean {
    return machineAnswers(linkedTarget()?.link.connection, 'launch.beforeStart');
}

/* The tasks that may run in a worktree before a chat starts or after it settles: a task with a command, never a service or a group. */
export function worktreeTaskCandidates(document: LaunchesDocument): LaunchConfigEntry[] {
    return document.launches.filter((launch) => launch.kind === 'task' && (launch.command ?? '').trim() !== '');
}

/* Puts a launch on the chip, and its run in a worktree in the panel when one is named. */
export function chooseLaunch(launchId: string, worktree?: string): void {
    const at = target();
    if (at !== null) {
        useUi.getState().chooseLaunch(at.key, launchId);
        useLaunches.getState().showRun(at.key, worktree === undefined ? null : worktreeRunKey(launchId, worktree));
    }
}

export function chosenLaunchId(): string | null {
    const at = target();
    if (at === null) {
        return null;
    }
    const document = useLaunches.getState().documents[at.key];
    return document === undefined ? null : (chosenLaunch(document, useUi.getState().chosenLaunches[at.key])?.id ?? null);
}

/* What ⌥⌘R does: start the launch on the chip, or start it again while it runs. */
export function runChosenLaunch(): void {
    const at = target();
    const launchId = chosenLaunchId();
    if (at === null || launchId === null) {
        return;
    }
    const { documents, statuses } = useLaunches.getState();
    const views = launchViews(documents[at.key] ?? EMPTY_DOCUMENT, statuses[at.key] ?? {});
    void startLaunch(launchId, { restart: views.get(launchId)?.live === true });
}

interface LaunchAction {
    key: string;
    icon: LucideIcon;
    label: string;
    iconClassName?: string;
    run(): void;
}

/* What a launch offers in its phase: a force stop while it stops, a restart and a stop while it runs, else a start. A run in a worktree only stops. */
export function launchActions(view: LaunchView, t: Translate): LaunchAction[] {
    const { id, name } = view.launch;
    const { worktree } = view;
    if (view.phase === 'stopping') {
        return [{ key: 'force', icon: OctagonX, label: t('forceStop', { name }), run: () => void stopLaunch(id, true, worktree) }];
    }
    const stop = { key: 'stop', icon: Square, iconClassName: 'fill-current', label: t('stop', { name }), run: () => void stopLaunch(id, false, worktree) };
    if (worktree !== undefined) {
        return view.live ? [stop] : [];
    }
    if (view.live) {
        return [{ key: 'restart', icon: RotateCw, label: t('restart', { name }), run: () => void startLaunch(id, { restart: true }) }, stop];
    }
    return [{ key: 'start', icon: Play, iconClassName: 'fill-current', label: t('start', { name }), run: () => void startLaunch(id) }];
}

export function stopChosenLaunch(): void {
    const launchId = chosenLaunchId();
    if (launchId !== null) {
        void stopLaunch(launchId);
    }
}

/* The launch's output in the panel, which also makes it the one on the chip. */
export function showLaunchOutput(launchId?: string, owner?: LaunchOwner, worktree?: string): void {
    if (owner !== undefined && target(owner) === null) {
        return;
    }
    if (launchId !== undefined) {
        chooseLaunch(launchId, worktree);
    }
    useUi.getState().setPanel({ open: true, kind: 'launches' });
}

/* Reveals the first view, or else node within it, that shows what `shows` looks for; false when none does. */
function revealShowing(shows: (item: { kind: string; url?: unknown; device?: DeviceReference }) => boolean): boolean {
    for (const view of useDocument.getState().views) {
        const found = shows(view) ? view : nodesOfView(view).find(shows);
        if (found !== undefined) {
            revealNode(found.id);
            return true;
        }
    }
    return false;
}

/* The page at a launch's address: the browser that already shows it, else a new one on the canvas on screen, or as a view where there is none. */
export function openLaunchAddress(url: string): void {
    const origin = originOf(url);
    if (origin !== null && revealShowing((item) => item.kind === 'browser' && typeof item.url === 'string' && originOf(item.url) === origin)) {
        return;
    }

    void (hasActiveCanvas(useDocument.getState()) ? createNodeAction('browser', { url }) : createViewAction('browser', { url }));
}

/* The device a launch runs on: the node or view that already shows it, else a new device view. */
export function showLaunchDevice(device: DeviceInfo): void {
    if (!revealShowing((item) => item.kind === 'device' && item.device !== undefined && deviceMatches(device, item.device))) {
        void createViewAction('device', { device: deviceReferenceOf(device) });
    }
}
