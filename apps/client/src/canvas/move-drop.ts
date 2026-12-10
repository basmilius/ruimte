import { messageOf } from '@adecore/ui';
import { contentRect } from '@ruimte/contracts';
import i18next from 'i18next';
import type { StoreApi } from 'zustand';
import { moveSelectionToViewAction, type MoveSelectionOutcome } from '@/action-port/person-actions';
import { snapToGrid, toWorld, type Point, type Rect } from '@/canvas-model/math';
import { moveIdsOf, moveTargetsOf, type MovePick, type MoveTarget } from '@/canvas/move-pick';
import { moveToCanvas, runConfirmedMove } from '@/canvas/move-to';
import { showView } from '@/project/views';
import { carriedByGroups, defaultCanvases, type CanvasState } from '@/state/canvas';
import { canStandInCell, useDocument } from '@/state/document';
import { useToasts } from '@/state/toasts';
import { startNodeDrag, type ClientPoint, type NodeDropSpot } from '@/surface/node-drag';

/*
 * A selection dragged off its canvas onto another one: what `surface/node-drag.ts` asks the canvas
 * about, and the drop. The move itself is `Move to` (`canvas/move-to.ts`), with its question about
 * what the move would cut and its toast, so a drag and the menu never differ in what they do.
 */

/* The frame around everything a move takes: what was picked and what the groups among it hold. */
export function carriedFrame(canvas: Pick<CanvasState, 'nodes' | 'texts' | 'lines'>, ids: string[]): Rect | null {
    const all = [...new Set([...ids, ...carriedByGroups(canvas.nodes, canvas.texts, ids, canvas.lines)])];
    return contentRect({
        nodes: all.flatMap((id) => canvas.nodes[id] ?? []),
        texts: all.flatMap((id) => canvas.texts[id] ?? []),
        lines: all.flatMap((id) => canvas.lines[id] ?? [])
    });
}

/*
 * Where the top left corner of what moves lands, so the point it was grabbed at stands under the
 * pointer. `grab` is that point measured from the corner; the corner goes on the grid.
 */
export function landingPoint(pointer: Point, grab: Point): Point {
    return { x: snapToGrid(pointer.x - grab.x), y: snapToGrid(pointer.y - grab.y) };
}

/* Whether a view takes a selection dragged off `sourceViewId`: another canvas of the project that is not hidden and not in another window. */
export function takesSelection(sourceViewId: string, viewId: string): boolean {
    const state = useDocument.getState();
    return moveTargetsOf(state.views, sourceViewId).some((target) => target.id === viewId) && canStandInCell(state, viewId);
}

/*
 * Where the pointer is on the canvas a cell shows, in that canvas's own units. Null over the cell's
 * bar or while the canvas has no editor yet, where there is no point to name.
 */
function worldPointIn(cell: HTMLElement, viewId: string, pointer: ClientPoint): Point | null {
    const canvas = defaultCanvases.peek(viewId)?.getState();
    const surface = cell.querySelector<HTMLElement>('[data-canvas-surface]');
    if (canvas === undefined || canvas.loading || surface === null) {
        return null;
    }
    const box = surface.getBoundingClientRect();
    if (pointer.clientX < box.left || pointer.clientX > box.right || pointer.clientY < box.top || pointer.clientY > box.bottom) {
        return null;
    }
    return toWorld(canvas.camera, { x: pointer.clientX - box.left, y: pointer.clientY - box.top });
}

/*
 * The move to a point. `moveToCanvas` takes no point, so this one runs as a question that is answered
 * at once: the path a confirmed move takes, which asks about what the move would cut and shows the toast.
 */
async function moveToPoint(pick: MovePick, target: MoveTarget, at: Point): Promise<void> {
    const to = { viewId: target.id };
    const pending: Extract<MoveSelectionOutcome, { status: 'confirm' }> = {
        status: 'confirm',
        title: '',
        consequences: [],
        confirm: () => moveSelectionToViewAction(pick.store, pick.ids, to, { at }),
        cancel: () => undefined
    };
    try {
        await runConfirmedMove({ pick, target: to, targetName: target.name, consequences: [], pending }, to, target.name);
    } catch (error) {
        useToasts.getState().show({ kind: 'error', title: i18next.t('canvas:move.failed', { view: target.name }), description: messageOf(error) });
    }
}

/* On a tab or a sidebar row the selection goes beside what the canvas has; in a cell the grabbed point lands under the pointer. */
function dropOn(pick: MovePick, spot: NodeDropSpot, pointer: ClientPoint, grab: Point): void {
    const target = moveTargetsOf(useDocument.getState().views, pick.store.getState().viewId).find((candidate) => candidate.id === spot.viewId);
    if (target === undefined) {
        return;
    }
    const world = spot.place === 'cell' ? worldPointIn(spot.element, spot.viewId, pointer) : null;
    void (world === null ? moveToCanvas(pick, target) : moveToPoint(pick, target, landingPoint(world, grab)));
}

/* Back over its own canvas the selection is placed there, as the one ordinary move the drag would have been. */
function putBack(pick: MovePick, sourceViewId: string, spot: NodeDropSpot, pointer: ClientPoint, grabbed: Point): void {
    const store = defaultCanvases.peek(sourceViewId);
    const world = worldPointIn(spot.element, sourceViewId, pointer);
    if (store === null || world === null) {
        return;
    }
    const dx = snapToGrid(world.x - grabbed.x);
    const dy = snapToGrid(world.y - grabbed.y);
    if (dx === 0 && dy === 0) {
        return;
    }
    // A canvas that left the screen and came back has a new editor, which holds no selection.
    if (store !== pick.store) {
        store.getState().select(pick.ids);
    }
    store.getState().moveSelected(dx, dy, true);
    store.getState().settleMove();
}

/*
 * Takes the selection of a canvas along with the pointer that was moving it and has left the canvas.
 * `grabbed` is the point on the canvas the press began at, and the selection stands where it stood then.
 */
export function carrySelection(store: StoreApi<CanvasState>, grabbed: Point, pointer: ClientPoint & { pointerId: number }): void {
    const canvas = store.getState();
    const sourceViewId = canvas.viewId;
    const ids = moveIdsOf(canvas);
    const frame = carriedFrame(canvas, ids);
    if (sourceViewId === null || frame === null) {
        return;
    }
    const pick = { store, ids };
    const grab = { x: grabbed.x - frame.x, y: grabbed.y - frame.y };
    const only = ids.length === 1 ? canvas.nodes[ids[0]!]?.title.trim() : undefined;
    startNodeDrag(
        {
            sourceViewId,
            label: only !== undefined && only !== '' ? only : i18next.t('shell:nodeDrag.items', { count: ids.length }),
            takes: (viewId) => takesSelection(sourceViewId, viewId),
            open: (spot) => (spot.place === 'tab' ? useDocument.getState().activateTab(spot.viewId) : showView(spot.viewId)),
            drop: (spot, at) => dropOn(pick, spot, at, grab),
            back: (spot, at) => putBack(pick, sourceViewId, spot, at, grabbed)
        },
        pointer
    );
}
