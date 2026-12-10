import { messageOf, UNDO_MS } from '@adecore/ui';
import { ActionRefusal } from '@ruimte/actions';
import { designFolderOf, edgeKindCounts, isCanvasView, isDesignNode, withItemsOnView, type ProjectView } from '@ruimte/contracts';
import i18next from 'i18next';
import type { StoreApi } from 'zustand';
import { perform } from '@/action-port/perform';
import { moveSelectionToViewAction, type MoveSelectionOutcome, type MoveSelectionTarget } from '@/action-port/person-actions';
import { showView } from '@/project/views';
import { createDialogState } from '@/registry/dialog-state';
import { canvasSettled, defaultCanvases, type CanvasState } from '@/state/canvas';
import { canStandInCell, useDocument } from '@/state/document';
import { isCrossMoveRefusal } from '@/state/moved-items';
import { useToasts } from '@/state/toasts';
import { keyOf } from '@/surface/shortcut-overrides';
import { nameOf } from '@/views/active-view';

/* What a person picked to move, read when the menu opened: the canvas it was on and the ids on it. */
export interface MovePick {
    store: StoreApi<CanvasState>;
    ids: string[];
}

export interface MoveTarget {
    id: string;
    name: string;
}

/*
 * What a move takes: the selection when the item clicked is in it (or nothing was clicked), else the
 * item alone. A connector between nodes is no item of its own; it goes along with both its ends.
 */
export function moveIdsOf(canvas: Pick<CanvasState, 'selection' | 'nodes' | 'texts' | 'lines'>, clickedId?: string): string[] {
    const movable = (id: string): boolean => canvas.nodes[id] !== undefined || canvas.texts[id] !== undefined || canvas.lines[id] !== undefined;
    if (clickedId !== undefined && !canvas.selection.includes(clickedId)) {
        return movable(clickedId) ? [clickedId] : [];
    }
    return canvas.selection.filter(movable);
}

export function pickOf(store: StoreApi<CanvasState>, clickedId?: string): MovePick {
    return { store, ids: moveIdsOf(store.getState(), clickedId) };
}

/* The canvases of the project in the sidebar's order, without the one moved from and without hidden ones. */
export function moveTargetsOf(views: readonly ProjectView[], sourceViewId: string | null): MoveTarget[] {
    return views.filter((view) => isCanvasView(view) && view.id !== sourceViewId && view.hidden !== true).map((view) => ({ id: view.id, name: nameOf(view) }));
}

/* The name a new canvas starts with: the group's when the pick is one group, else a canvas's own. */
export function newCanvasNameOf(pick: MovePick): string {
    const only = pick.ids.length === 1 ? pick.store.getState().nodes[pick.ids[0]!] : undefined;
    return only?.kind === 'group' && only.title.trim() !== '' ? only.title.trim() : i18next.t('shell:menu.kinds.canvas');
}

/* A stand-in id for a canvas not made yet, never one a view has. */
const PROBE_ID = '\u0000move-probe';

/*
 * What a person should know before the move, in their own words: the lines that cannot cross and what
 * each kind took from an agent, whether what moves changes who sees it, and the folder of a design that
 * changes sides with it. The one list a dialog shows, worked out on the document as the editors hold it
 * now; the action works it out again when it saves.
 */
export function moveConsequencesOf(pick: MovePick, target: MoveSelectionTarget): string[] {
    const sourceViewId = pick.store.getState().viewId;
    if (sourceViewId === null) {
        return [];
    }
    const state = useDocument.getState();
    const move = withItemsOnView(
        state.exportViews(),
        sourceViewId,
        pick.ids,
        'viewId' in target ? { viewId: target.viewId } : { newCanvas: { id: PROBE_ID, name: target.newViewName } }
    );
    if (move === null) {
        return [];
    }
    const counts = edgeKindCounts(move.droppedEdges);
    const lines = (['context', 'target', 'origin', 'other'] as const)
        .filter((kind) => counts[kind] > 0)
        .map((kind) => i18next.t(`canvas:move.lines.${kind}`, { count: counts[kind] }));
    const fromShared = state.shared.includes(sourceViewId);
    // A new canvas is private.
    const toShared = 'viewId' in target && state.shared.includes(target.viewId);
    const sharing = fromShared === toShared ? [] : [i18next.t(toShared ? 'canvas:move.toShared' : 'canvas:move.toPrivate')];
    const held = pick.store.getState().nodes;
    const designs = move.nodeIds.flatMap((id) => {
        const node = held[id];
        if (node === undefined || !isDesignNode(node) || node.path === undefined) {
            return [];
        }
        const from = designFolderOf({ path: node.path }, fromShared);
        const to = designFolderOf({ path: node.path }, toShared);
        return from === to ? [] : [i18next.t('canvas:move.designFolder', { design: node.title, from, to })];
    });
    return [...lines, ...sharing, ...designs];
}

/* An answer the action wants before it saves, held while the dialog shows it. */
export interface MoveQuestion {
    pick: MovePick;
    /* Null while the person still names a new canvas. */
    target: MoveSelectionTarget | null;
    targetName: string;
    consequences: string[];
    /* The action's own question, when it asked one; the dialog answers it rather than starting again. */
    pending: Extract<MoveSelectionOutcome, { status: 'confirm' }> | null;
}

/* The question `MoveToDialog` shows, or null while it is closed. */
export const moveToDialog = createDialogState<MoveQuestion>();

function ask(question: MoveQuestion): void {
    moveToDialog.open(question);
}

/* A new canvas always asks for its name, with what the move would take along in the same dialog. */
export function askMoveToNewCanvas(pick: MovePick): void {
    if (pick.ids.length === 0) {
        return;
    }
    const name = newCanvasNameOf(pick);
    ask({ pick, target: null, targetName: name, consequences: moveConsequencesOf(pick, { newViewName: name }), pending: null });
}

/* To a canvas the project has: at once, or after the question the action asks when a move takes something away. */
export async function moveToCanvas(pick: MovePick, target: MoveTarget): Promise<void> {
    if (pick.ids.length === 0) {
        return;
    }
    const outcome = await moveSelectionToViewAction(pick.store, pick.ids, { viewId: target.id });
    settle(pick, { viewId: target.id }, target.name, outcome, true);
}

/*
 * Runs the move a dialog confirmed. A refusal is thrown, so the dialog keeps it on screen as the reason;
 * a second question (the project changed meanwhile) goes back to the dialog.
 */
export async function runConfirmedMove(question: MoveQuestion, target: MoveSelectionTarget, targetName: string): Promise<void> {
    if (question.pending === null) {
        // The list was worked out when the dialog opened. A person confirms only what they read, so a list that changed since is shown first.
        const consequences = moveConsequencesOf(question.pick, target);
        if (consequences.length !== question.consequences.length || consequences.some((line, i) => line !== question.consequences[i])) {
            moveToDialog.set({ ...question, consequences });
            return;
        }
    }
    const outcome =
        question.pending !== null
            ? await question.pending.confirm()
            : await moveSelectionToViewAction(question.pick.store, question.pick.ids, target, { confirmed: true });
    settle(question.pick, target, targetName, outcome, false);
}

function settle(pick: MovePick, target: MoveSelectionTarget, targetName: string, outcome: MoveSelectionOutcome, toastRefusal: boolean): void {
    if (outcome.status === 'moved') {
        offerMoveUndo(outcome.output.targetViewId, outcome.output.target, outcome.output.movedIds, outcome.undo);
        return;
    }
    if (outcome.status === 'confirm') {
        ask({ pick, target, targetName, consequences: moveConsequencesOf(pick, target), pending: outcome });
        return;
    }
    if (!toastRefusal) {
        throw new Error(outcome.message);
    }
    useToasts.getState().show({ kind: 'error', title: i18next.t('canvas:move.failed', { view: targetName }), description: outcome.message });
}

const MOVE_TOAST = 'moved-items-';
let toastCounter = 0;

/*
 * Shows the target with what moved selected, once its editor holds it, and in view once it has a size.
 * The person stays where they were until they ask.
 */
function openCanvas(viewId: string, ids: readonly string[]): void {
    showView(viewId);
    // Another window has this canvas and came to the front with it. Its editor is not in this one, so nothing here selects or waits.
    if (!canStandInCell(useDocument.getState(), viewId)) {
        return;
    }
    const offs: (() => void)[] = [];
    const stop = (): void => {
        for (const off of offs.splice(0)) {
            off();
        }
    };
    const check = (): void => {
        const store = defaultCanvases.peek(viewId);
        const canvas = store?.getState();
        if (canvas === undefined || canvas.loading) {
            return;
        }
        const present = ids.filter((id) => canvas.nodes[id] !== undefined || canvas.texts[id] !== undefined || canvas.lines[id] !== undefined);
        // A canvas that holds none of them any more (undone, moved on) has nothing to show.
        stop();
        if (present.length === 0) {
            return;
        }
        canvas.select(present);
        void canvasSettled(viewId).then((settled) => {
            if (settled) {
                defaultCanvases.peek(viewId)?.getState().zoomToSelection();
            }
        });
    };
    offs.push(
        defaultCanvases.subscribe((changed) => {
            if (changed === viewId) {
                check();
            }
        }),
        defaultCanvases.subscribeShape(check)
    );
    check();
}

/*
 * Says where the items went, with the way there and the way back. Undo here is the step the undo key
 * takes on either canvas, so the toast goes once the key took the move back and nothing is undone twice.
 */
function offerMoveUndo(viewId: string, name: string, movedIds: readonly string[], undo: () => Promise<void>): void {
    toastCounter += 1;
    const id = `${MOVE_TOAST}${toastCounter}`;
    // The move this toast speaks of, as the document remembers it: the newest one to that canvas.
    const moveId = useDocument.getState().crossMoves.findLast((move) => !move.undone && move.moved.targetViewId === viewId)?.id;
    const off = useDocument.subscribe((state, before) => {
        if (state.crossMoves !== before.crossMoves && !state.crossMoves.some((move) => move.id === moveId && !move.undone)) {
            useToasts.getState().dismiss(id);
        }
    });
    useToasts.getState().show({
        id,
        kind: 'success',
        title: i18next.t('canvas:move.moved', { count: movedIds.length, view: name }),
        lifetime: UNDO_MS,
        actions: [
            {
                label: i18next.t('canvas:move.openCanvas'),
                run: () => {
                    useToasts.getState().dismiss(id);
                    openCanvas(viewId, movedIds);
                }
            },
            {
                label: i18next.t('common:action.undo'),
                shortcut: keyOf('undo'),
                run: () => {
                    useToasts.getState().dismiss(id);
                    undo().catch((error: unknown) =>
                        useToasts.getState().show({ kind: 'error', title: i18next.t('canvas:move.undoFailed'), description: messageOf(error) })
                    );
                }
            }
        ],
        onClose: off
    });
}

/*
 * The undo or redo key on the view in front. A step that is a move between canvases is saved the way
 * the move was and may be refused (stale, the machine away); that is said here, since nothing on screen
 * shows it. Any other refusal is one the person sees on screen already.
 */
export function stepHistory(step: 'undo' | 'redo'): void {
    const viewId = useDocument.getState().activeViewId;
    if (viewId === null) {
        return;
    }
    perform(step === 'undo' ? 'history.undo' : 'history.redo', { viewId }).catch((error: unknown) => {
        if (error instanceof ActionRefusal && isCrossMoveRefusal(error.details)) {
            useToasts.getState().show({
                kind: 'error',
                title: i18next.t(step === 'undo' ? 'canvas:move.undoFailed' : 'canvas:move.redoFailed'),
                description: error.message
            });
        }
    });
}
