import { createCanvasStore, type CanvasNode } from '@/state/canvas';

type CanvasStore = ReturnType<typeof createCanvasStore>;

/* A canvas store that opened a view with these nodes. */
export function canvasWith(...nodes: CanvasNode[]): CanvasStore {
    const store = createCanvasStore();
    store.getState().loadView({ kind: 'canvas', id: 'view', name: 'Canvas', nodes, texts: [], edges: [], layouts: [] }, null);
    return store;
}

/* Selects nodes, moves them and lets go, the way a drag on the canvas ends. */
export function dragNodes(store: CanvasStore, ids: string[], dx: number, dy: number): void {
    store.getState().select(ids);
    store.getState().moveSelected(dx, dy, true);
    store.getState().settleMove();
}
