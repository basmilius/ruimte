import { isCanvasView, type ProjectView } from '@ruimte/contracts';
import type { StoreApi } from 'zustand';
import type { CanvasState } from '@/state/canvas';
import { nameOf } from '@/views/active-view';

/*
 * What a move takes and where it may go, apart from the dialog, the toast and the action in `move-to.ts`:
 * the context menu reads these on the start screen's chunk too, which never loads those.
 */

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
