import { messageOf, UNDO_MS } from '@adecore/ui';
import { ActionRefusal } from '@ruimte/actions';
import i18next from 'i18next';
import { perform } from '@/action-port/perform';
import { moveSelectionToViewAction, type MoveSelectionOutcome, type MoveSelectionTarget } from '@/action-port/person-actions';
import type { Point } from '@/canvas-model/math';
import type { MovePick, MoveTarget } from '@/canvas/move-pick';
import { showView } from '@/project/views';
import { createDialogState } from '@/registry/dialog-state';
import { canvasSettled, defaultCanvases } from '@/state/canvas';
import { canStandInCell, useDocument } from '@/state/document';
import { isCrossMoveRefusal, weighItemsMove } from '@/state/moved-items';
import { useToasts } from '@/state/toasts';
import { keyOf } from '@/surface/shortcut-overrides';

/* The name a new canvas starts with: the group's when the pick is one group, else a canvas's own. */
export function newCanvasNameOf(pick: MovePick): string {
    const only = pick.ids.length === 1 ? pick.store.getState().nodes[pick.ids[0]!] : undefined;

    return only?.kind === 'group' && only.title.trim() !== '' ? only.title.trim() : i18next.t('shell:menu.kinds.canvas');
}

/* A stand-in id for a canvas not made yet, never one a view has. */
const PROBE_ID = '\u0000move-probe';

const LINE_KINDS = ['context', 'target', 'origin', 'other'] as const;

/*
 * What a person should know before the move, in their own words: the lines that cannot cross and what
 * each kind took from an agent, whether what moves changes who sees it, and the folder of a design that
 * changes sides with it. Worded from the one weighing the action is held to when it saves
 * (`weighItemsMove`), on the document as the editors hold it now.
 */
export function moveConsequencesOf(pick: MovePick, target: MoveSelectionTarget): string[] {
    const sourceViewId = pick.store.getState().viewId;

    if (sourceViewId === null) {
        return [];
    }

    const state = useDocument.getState();

    const weighed = weighItemsMove(
        state.exportViews(),
        state.shared,
        sourceViewId,
        pick.ids,
        'viewId' in target ? { viewId: target.viewId } : { newCanvas: { id: PROBE_ID, name: target.newViewName } }
    );

    if (weighed === null) {
        return [];
    }

    const { cutLines, sharing, designFolders } = weighed.effects;

    return [
        ...LINE_KINDS.filter((kind) => cutLines[kind] > 0).map((kind) => i18next.t(`canvas:move.lines.${kind}`, { count: cutLines[kind] })),
        ...(sharing === null ? [] : [i18next.t(sharing === 'shared' ? 'canvas:move.toShared' : 'canvas:move.toPrivate')]),
        ...designFolders.map((folder) => i18next.t('canvas:move.designFolder', folder))
    ];
}

/* An answer the action wants before it saves, held while the dialog shows it. */
export interface MoveQuestion {
    pick: MovePick;
    /* Null while the person still names a new canvas. */
    target: MoveSelectionTarget | null;
    targetName: string;
    /* Where on the target the pick was dropped; null puts it beside what the target has. */
    at: Point | null;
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
    ask({ pick, target: null, targetName: name, at: null, consequences: moveConsequencesOf(pick, { newViewName: name }), pending: null });
}

/*
 * To a canvas the project has: at once, or after the question the action asks when a move takes
 * something away. `at` is where a drop put the top left corner of the pick on that canvas.
 */
export async function moveToCanvas(pick: MovePick, target: MoveTarget, at: Point | null = null): Promise<void> {
    if (pick.ids.length === 0) {
        return;
    }

    const to = { viewId: target.id };
    const outcome = await moveSelectionToViewAction(pick.store, pick.ids, to, { at });
    settle({ pick, target: to, targetName: target.name, at }, outcome, true);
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
            : await moveSelectionToViewAction(question.pick.store, question.pick.ids, target, { confirmed: true, at: question.at });

    settle({ pick: question.pick, target, targetName, at: question.at }, outcome, false);
}

type Asked = Pick<MoveQuestion, 'pick' | 'targetName' | 'at'> & { target: MoveSelectionTarget };

function settle(asked: Asked, outcome: MoveSelectionOutcome, toastRefusal: boolean): void {
    if (outcome.status === 'moved') {
        offerMoveUndo(outcome.output.targetViewId, outcome.output.target, outcome.output.movedIds, outcome.undo);

        return;
    }

    if (outcome.status === 'confirm') {
        ask({ ...asked, consequences: moveConsequencesOf(asked.pick, asked.target), pending: outcome });

        return;
    }

    if (!toastRefusal) {
        throw new Error(outcome.message);
    }

    useToasts.getState().show({ kind: 'error', title: i18next.t('canvas:move.failed', { view: asked.targetName }), description: outcome.message });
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
