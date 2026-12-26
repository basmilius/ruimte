import type { ChatPromptClients } from '@adecore/agents-react/prompts';
import { messageOf } from '@adecore/ui';
import { ActionRefusal, MAX_TITLE_LENGTH, type ActionInput, type ActionOutput, type ActionRegistry, type ActionResult } from '@ruimte/actions';
import {
    clipText,
    flagOf,
    isCanvasView,
    isOpenableView,
    type AgentKind,
    type ComputerApprovalChoice,
    type DeviceReference,
    type NodeAccent,
    type ProjectIconChoice
} from '@ruimte/contracts';
import i18next from 'i18next';
import type { StoreApi } from 'zustand';
import {
    clientRegistry,
    GIT_OPERATION,
    ignoreRefusal,
    PERSON_ACTION_CALL,
    perform,
    type CreatableNodeKind,
    type CreatableViewKind
} from '@/action-port/perform';
import type { Point } from '@/canvas-model/math';
import type { CellAt, SplitDirection, SplitZone } from '@/layout/split';
import type { AgentSession } from '@/state/agent-availability';
import { defaultCanvases, focusedCanvas, type CanvasState, type Locks } from '@/state/canvas';
import { closeCellsRightOfGuarded, closeOtherCellsGuarded } from '@/state/cell-close';
import { activeViewId, activeViewOf, useDocument, viewOfNode } from '@/state/document';
import { lastFlagColor, rememberFlagColor } from '@/state/flag-color';
import { backOffer, showMoveToast } from '@/state/show-toast';
import { closeTabGuarded, closeTabsAround, type TabsClosing } from '@/state/tab-close';
import { useToasts } from '@/state/toasts';
import { nodesOfView } from '@/state/view-nodes';

/* The prompt cards answer as the person whose click it was, through the actions Voice asks for too. */
export const PERSON_PROMPT_CLIENTS: ChatPromptClients = {
    approve: async (chatId, requestId, decision, message) => {
        await perform('chat.approve', { chatId, requestId, decision, message: message ?? null });
    },
    answer: async (chatId, requestId, answers) => {
        await perform('chat.answer', {
            chatId,
            requestId,
            answers: Object.entries(answers).map(([questionId, answer]) => ({ questionId, answer }))
        });
    },
    dismiss: async (chatId, itemId) => {
        await perform('chat.dismissQuestion', { chatId, itemId });
    }
};

/* The machine's own card about operating an app, answered the same way; false when it no longer waited. */
export async function answerComputerAsPerson(requestId: string, choice: ComputerApprovalChoice): Promise<boolean> {
    return (await perform('computer.answerApproval', { requestId, choice })).accepted;
}

export function focusViewAction(viewId: string): void {
    void perform('view.focus', { viewId }).catch(ignoreRefusal);
}

/*
 * A view of the project opened beside the one in the focused cell, as a tab. Not an action of the catalog: only a
 * person at a grid asks for this. A toast says so and offers the way back, as for any show.
 */
export function openInNewTabAction(viewId: string): void {
    const state = useDocument.getState();
    const view = state.views.find((candidate) => candidate.id === viewId);
    const shown = view === undefined || !isOpenableView(view) ? null : state.showView(viewId, { newTab: true });
    if (view !== undefined && shown?.tab !== undefined) {
        showMoveToast(i18next.t('project:showView.newTab', { view: view.name ?? viewId }), backOffer(shown));
    }
}

export function renameViewAction(viewId: string, name: string): void {
    void perform('view.rename', { viewId, name }).catch(ignoreRefusal);
}

/* A name carried over from something that already has one may predate the limit; it is cut, never refused. */
function carriedName(name: string | undefined): string | null {
    return name === undefined ? null : clipText(name.trim(), MAX_TITLE_LENGTH) || null;
}

interface CreateViewOptions extends AgentSession {
    name?: string;
    url?: string;
    browserOwner?: string;
    path?: string;
    provider?: AgentKind;
    device?: DeviceReference;
}

export async function createViewAction(kind: CreatableViewKind, options: CreateViewOptions = {}): Promise<string | null> {
    const created = await perform('view.create', {
        kind,
        name: carriedName(options.name),
        url: options.url ?? null,
        browserOwner: options.browserOwner ?? null,
        command: null,
        path: options.path ?? null,
        provider: options.provider ?? null,
        account: options.account ?? null,
        device: options.device ?? null,
        resume: options.resume ?? null,
        cwd: options.cwd ?? null
    }).catch((error: unknown) => {
        // A design waits for its folders on the machine, so nothing on screen says that it failed.
        if (kind === 'design') {
            useToasts.getState().show({ kind: 'error', title: i18next.t('shell:design.addFailed'), description: messageOf(error) });
        }
        return null;
    });
    return created?.viewId ?? null;
}

/* Null puts the view at the top of the list. */
export async function moveViewAction(viewId: string, afterViewId: string | null): Promise<void> {
    await perform('view.move', { viewId, afterViewId }).catch(ignoreRefusal);
}

export function deleteViewAction(viewId: string): void {
    void perform('view.delete', { viewId }, { confirmed: true }).catch(ignoreRefusal);
}

export function duplicateViewAction(viewId: string): void {
    void perform('view.duplicate', { viewId }).catch(ignoreRefusal);
}

export function placeViewOnCanvasAction(viewId: string, canvasViewId: string | null = null): void {
    void perform('view.placeOnCanvas', { viewId, canvasViewId }).catch(ignoreRefusal);
}

export async function showViewOnCanvasAction(viewId: string): Promise<string | null> {
    return (await perform('view.showOnCanvas', { viewId }).catch(ignoreRefusal))?.nodeId ?? null;
}

/* Resolves how to take it back, or null when nothing happened. */
export async function shareViewAction(viewId: string, shared: boolean): Promise<{ view: string; undo: () => void } | null> {
    const result = await (await clientRegistry()).execute('view.share', { viewId, shared }, PERSON_ACTION_CALL);
    if (result.status !== 'completed') {
        return null;
    }
    const { undoToken } = result;
    return {
        view: result.output.view,
        undo: () => {
            if (undoToken) {
                void clientRegistry().then((actions) => actions.undo(undoToken, PERSON_ACTION_CALL));
            }
        }
    };
}

export function focusNodeAction(viewId: string | null, nodeId: string): void {
    if (viewId !== null) {
        void perform('node.focus', { viewId, nodeId }).catch(ignoreRefusal);
    }
}

export function duplicateNodeAction(viewId: string | null, nodeId: string): void {
    if (viewId !== null) {
        void perform('node.duplicate', { viewId, nodeId }).catch(ignoreRefusal);
    }
}

export function renameNodeAction(viewId: string | null, nodeId: string, name: string): void {
    if (viewId !== null) {
        void perform('node.rename', { viewId, nodeId, name }).catch(ignoreRefusal);
    }
}

export function colorNodeAction(viewId: string | null, nodeId: string, color: NodeAccent | null): void {
    if (viewId !== null) {
        void perform('node.setColor', { viewId, nodeId, color }).catch(ignoreRefusal);
    }
}

/* The lines a node leaves behind were asked about by the promote dialog, when it had any. */
export function promoteNodeAction(nodeId: string): void {
    const viewId = viewOfNode(useDocument.getState().views, nodesOfView, nodeId)?.id ?? activeViewId();
    if (viewId !== null) {
        void perform('node.promoteToView', { viewId, nodeId }, { confirmed: true }).catch(ignoreRefusal);
    }
}

/* Where a selection goes: a canvas the project has, or a new one made in the same change under this name. */
export type MoveSelectionTarget = { viewId: string } | { newViewName: string };

/*
 * How a move of a selection went, for the surface that asked: it shows the question, the refusal or the
 * toast itself. `confirm` may answer another question when the project moved on while the person decided,
 * since the consequences are weighed again on the revision the move is saved on.
 */
export type MoveSelectionOutcome =
    | { status: 'moved'; output: ActionOutput<'canvas.moveToView'>; undo: () => Promise<void> }
    | { status: 'confirm'; title: string; consequences: string[]; confirm: () => Promise<MoveSelectionOutcome>; cancel: () => void }
    | { status: 'refused'; code: string; message: string };

type MoveInput = ActionInput<'canvas.moveToView'>;

/*
 * The registry's answer in the words of the surface. A confirmed move whose consequences changed while
 * the person decided comes back as the question about the new ones, asked on the project as it is now.
 */
async function moveOutcomeOf(actions: ActionRegistry<void>, input: MoveInput, result: ActionResult<'canvas.moveToView'>): Promise<MoveSelectionOutcome> {
    if (result.status === 'failed' && result.error.code === 'consequences-changed') {
        const again = (await actions.execute('canvas.moveToView', input, PERSON_ACTION_CALL)) as ActionResult<'canvas.moveToView'>;
        return again.status === 'failed' && again.error.code === 'consequences-changed'
            ? { status: 'refused', code: again.error.code, message: again.error.message }
            : moveOutcomeOf(actions, input, again);
    }
    if (result.status === 'failed') {
        return { status: 'refused', code: result.error.code, message: result.error.message };
    }
    if (result.status === 'needs_confirmation') {
        const token = result.confirmationToken;
        return {
            status: 'confirm',
            title: result.confirmation.title,
            consequences: result.confirmation.consequences,
            confirm: async () => moveOutcomeOf(actions, input, (await actions.confirm(token, true, PERSON_ACTION_CALL)) as ActionResult<'canvas.moveToView'>),
            cancel: () => {
                void actions.confirm(token, false, PERSON_ACTION_CALL);
            }
        };
    }
    if (result.status !== 'completed') {
        return { status: 'refused', code: 'move-failed', message: 'The move did not finish.' };
    }
    const undoToken = result.undoToken;
    return {
        status: 'moved',
        output: result.output,
        undo: async () => {
            if (undoToken === undefined) {
                throw new ActionRefusal('unknown-undo', 'This move can no longer be undone.');
            }
            const undone = await actions.undo(undoToken, PERSON_ACTION_CALL);
            if (undone.status === 'failed') {
                throw new ActionRefusal(undone.error.code, undone.error.message, undone.error.details);
            }
        }
    };
}

/*
 * Moves what a person picked on one canvas to another or to a new one, every session running on. The
 * canvas is the store the pick was made in, so with two canvases on screen it is the one clicked. The
 * machine's answer decides: the move counts once its save is confirmed, and is taken back whole otherwise.
 * `confirmed` is for a surface that asked its own question first; it is asked again only when the
 * consequences changed by the time the move is saved. `at` is the point on the target where the top left
 * corner of the pick lands; without it the pick goes to the right of what the target has.
 */
export async function moveSelectionToViewAction(
    store: StoreApi<CanvasState>,
    ids: readonly string[],
    target: MoveSelectionTarget,
    options: { at?: Point | null; confirmed?: boolean } = {}
): Promise<MoveSelectionOutcome> {
    const viewId = store.getState().viewId;
    if (viewId === null) {
        return { status: 'refused', code: 'unknown-view', message: 'This canvas is no longer open.' };
    }
    const actions = await clientRegistry();
    const input = {
        viewId,
        ids: [...ids],
        targetViewId: 'viewId' in target ? target.viewId : null,
        newViewName: 'newViewName' in target ? target.newViewName : null,
        at: options.at ?? null
    };
    let result = (await actions.execute('canvas.moveToView', input, PERSON_ACTION_CALL)) as ActionResult<'canvas.moveToView'>;
    if (options.confirmed === true && result.status === 'needs_confirmation') {
        result = (await actions.confirm(result.confirmationToken, true, PERSON_ACTION_CALL)) as ActionResult<'canvas.moveToView'>;
    }
    return moveOutcomeOf(actions, input, result);
}

/*
 * The action names nodes and nothing else. A pick that also holds text or a line goes to its own store
 * in one step, so a single undo still brings all of it back.
 */
export function deleteNodesAction(store: StoreApi<CanvasState>, ids: readonly string[]): void {
    const canvas = store.getState();
    if (canvas.viewId !== null && defaultCanvases.peek(canvas.viewId) === store && ids.length > 0 && ids.every((id) => canvas.nodes[id] !== undefined)) {
        void perform('node.delete', { viewId: canvas.viewId, nodeIds: [...ids] }, { confirmed: true }).catch(ignoreRefusal);
        return;
    }
    canvas.select([...ids]);
    canvas.deleteSelected();
}

export function fitAction(viewId: string | null = activeViewId()): void {
    if (viewId !== null) {
        void perform('canvas.fit', { viewId }).catch(ignoreRefusal);
    }
}

interface CreateNodeOptions extends AgentSession {
    /* The canvas it goes on, when that is not the one in the focused cell. */
    viewId?: string | null;
    title?: string;
    /* Notes only: the body it starts with. */
    content?: string;
    url?: string;
    browserOwner?: string;
    provider?: AgentKind;
    /* The account of that CLI; absent is the one the person picked for new agents, else its default. */
    account?: string;
    /* Terminals only: typed in place of the CLI, in the environment of `account`. */
    command?: string;
    path?: string;
    /* The node's middle in world units, which a click or a drop knows and a menu does not. */
    at?: Point;
    /* Artifacts only: the one it shows. */
    artifact?: string;
    /* Artifacts only: the version it stays on; absent follows the latest. */
    artifactVersion?: string;
    /* Routines only: the routine of the project it shows. */
    routine?: string;
}

/* On the canvas on screen, at `at` or in free space near the middle of what it shows. Resolves the new node's id. */
export async function createNodeAction(kind: CreatableNodeKind, options: CreateNodeOptions = {}): Promise<string | null> {
    const viewId = options.viewId ?? activeViewId();
    if (viewId === null) {
        return null;
    }
    const created = await perform('node.create', {
        viewId,
        kind,
        title: carriedName(options.title),
        content: options.content ?? null,
        url: options.url ?? null,
        browserOwner: options.browserOwner ?? null,
        command: options.command ?? null,
        path: options.path ?? null,
        provider: options.provider ?? null,
        account: options.account ?? null,
        at: options.at ?? null,
        resume: options.resume ?? null,
        cwd: options.cwd ?? null,
        artifact: options.artifact ?? null,
        artifactVersion: options.artifactVersion ?? null,
        routine: options.routine ?? null
    }).catch(ignoreRefusal);
    return created?.nodeId ?? null;
}

export async function linkNodesAction(viewId: string, from: string, to: string): Promise<void> {
    await perform('link.create', { viewId, from, to: [to] }).catch(ignoreRefusal);
}

/* Empty and open for typing, the way a double-click on the canvas starts one. */
export function createTextAction(at: Point | null = null): void {
    const viewId = activeViewId();
    if (viewId !== null) {
        void perform('canvasText.create', { viewId, text: null, at }).catch(ignoreRefusal);
    }
}

/* A group never goes inside a new group, so only the other selected nodes become its members. */
export function groupSelectionAction(): void {
    const viewId = activeViewId();
    const { selection, nodes } = focusedCanvas().getState();
    const nodeIds = selection.filter((id) => {
        const node = nodes[id];
        return node !== undefined && node.kind !== 'group';
    });
    if (viewId === null || nodeIds.length === 0) {
        return;
    }
    void perform('group.create', { viewId, nodeIds }).catch(ignoreRefusal);
}

/* A refusal is the answer here: nothing moved, and the toast says why. */
export function arrangeGroupAction(viewId: string | null, groupId: string): void {
    if (viewId === null) {
        return;
    }
    perform('group.arrange', { viewId, groupId }).catch((error: unknown) => {
        useToasts.getState().show({ kind: 'error', title: i18next.t('canvas:group.arrange'), description: messageOf(error) });
    });
}

export function historyAction(step: 'undo' | 'redo', viewId: string | null = activeViewId()): void {
    if (viewId === null) {
        return;
    }
    void perform(step === 'undo' ? 'history.undo' : 'history.redo', { viewId }).catch(ignoreRefusal);
}

/* The layout dialog and the dock's delete corner are the person's answer; neither asks about replacing or losing one. */
export function saveLayoutAction(name: string): void {
    const viewId = activeViewId();
    if (viewId !== null) {
        void perform('layout.save', { viewId, name }, { confirmed: true }).catch(ignoreRefusal);
    }
}

export function applyLayoutAction(name: string): void {
    const viewId = activeViewId();
    if (viewId !== null) {
        void perform('layout.apply', { viewId, name }).catch(ignoreRefusal);
    }
}

export function deleteLayoutAction(name: string): void {
    const viewId = activeViewId();
    if (viewId !== null) {
        void perform('layout.delete', { viewId, name }, { confirmed: true }).catch(ignoreRefusal);
    }
}

/* Null sets every gesture at once. */
export function setLocksAction(locked: boolean, gestures: (keyof Locks)[] | null = null): void {
    const viewId = activeViewId();
    if (viewId !== null) {
        void perform('canvas.setLocks', { viewId, locked, gestures }).catch(ignoreRefusal);
    }
}

export function splitAction(direction: 'right' | 'down'): void {
    void perform('split.create', { direction, viewId: null }).catch(ignoreRefusal);
}

/* Null closes the focused cell. */
export function closeCellAction(viewId: string | null = null): void {
    void perform('split.close', { viewId }).catch(ignoreRefusal);
}

/* Every cell but the one at `at`, through the questions of their loose tabs. */
export function closeOtherCellsAction(at: CellAt): void {
    void closeOtherCellsGuarded(at);
}

export function closeCellsRightOfAction(at: CellAt): void {
    void closeCellsRightOfGuarded(at);
}

/*
 * A tab of a host goes. A loose view closes for good, with the guards a file with unsaved changes and a
 * table with unsubmitted edits have. A view of the project only leaves the screen, its session and its
 * place in the list stay, but a database view with unsubmitted edits asks first as well.
 */
export function closeTabAction(viewId: string): void {
    void closeTabGuarded(viewId);
}

/* The other tabs of the host, the ones to the right of it or all of them; a pinned tab stays. */
export function closeTabsAction(viewId: string, closing: TabsClosing): void {
    void closeTabsAround(viewId, closing);
}

export function focusCellAction(direction: SplitDirection): void {
    void perform('split.focus', { direction }).catch(ignoreRefusal);
}

/* A drop on a cell: `cellViewId` is the view standing in the cell it landed on. */
export function placeViewAction(viewId: string, cellViewId: string, zone: SplitZone): void {
    void perform('split.placeView', { viewId, paths: null, cellViewId, zone }).catch(ignoreRefusal);
}

export function placeFilesAction(paths: readonly string[], cellViewId: string, zone: SplitZone, tabGap?: number | null): void {
    if (paths.length > 0) {
        void perform('split.placeView', { viewId: null, paths: [...paths], cellViewId, zone, ...(tabGap === undefined ? {} : { tabGap }) }).catch(
            ignoreRefusal
        );
    }
}

/*
 * Everything on the canvas, text included. Like a delete, a store that is not the canvas's own editor
 * (a canvas shown inside another view) selects in place.
 */
export function selectAllAction(store: StoreApi<CanvasState>): void {
    const canvas = store.getState();
    const ids = [...canvas.order, ...Object.keys(canvas.texts), ...Object.keys(canvas.lines)];
    if (canvas.viewId !== null && defaultCanvases.peek(canvas.viewId) === store && ids.length > 0) {
        void perform('canvas.select', { viewId: canvas.viewId, nodeIds: ids }).catch(ignoreRefusal);
        return;
    }
    canvas.select(ids);
}
/* The cancel button of a git run: the run is named by the id its progress streams under. */
export function cancelGitRunAction(runId: string): void {
    void perform('operation.cancel', { operationId: `${GIT_OPERATION}${runId}` }).catch(ignoreRefusal);
}

/* Null takes the mark away. */
export function setViewIconAction(viewId: string, icon: ProjectIconChoice | null): void {
    void perform('view.setIcon', { viewId, icon: icon?.value ?? null }).catch(ignoreRefusal);
}

/* A color a person picks is the one the shortcut sets next; null takes the flags off. */
export function flagAction(ids: readonly string[], color: NodeAccent | null): void {
    if (color !== null) {
        rememberFlagColor(color);
    }
    void perform('flag.set', { ids: [...ids], color }).catch(ignoreRefusal);
}

/*
 * What the shortcut flags: the nodes selected on the canvas with the focus, else the view in the
 * focused cell. Flagged all over it takes the flags off; otherwise it flags the lot in the last color.
 */
export function toggleFlagAction(): void {
    const state = useDocument.getState();
    const view = activeViewOf(state);
    if (view === null) {
        return;
    }
    const selection = isCanvasView(view) ? focusedCanvas().getState().selection : [];
    const ids = selection.length > 0 ? selection : [view.id];
    const flagged = ids.every((id) => flagOf(state.flags, id) !== null);
    void perform('flag.set', { ids, color: flagged ? null : lastFlagColor() }).catch(ignoreRefusal);
}

/* A person's key or menu row is the answer, as a terminal's own Cmd+K always was. */
export function clearTerminalAction(terminalId: string): void {
    void perform('terminal.clear', { terminalId }, { confirmed: true }).catch(ignoreRefusal);
}

/* The body rebuilds its terminal once the fresh session is asked for; the action only asks. */
export function restartTerminalAction(terminalId: string): void {
    void perform('terminal.restart', { terminalId }).catch(ignoreRefusal);
}

export function resumeTerminalAgentAction(terminalId: string): void {
    void perform('terminal.resumeAgent', { terminalId }).catch(ignoreRefusal);
}
