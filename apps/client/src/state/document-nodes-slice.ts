import {
    designNodeChats,
    isCanvasView,
    isDesignView,
    isSessionView,
    mapDesignChats,
    sessionKindOfView,
    withNodeAsView,
    withItemsOnView,
    withViewAsNode,
    type ProjectCanvasView,
    type ProjectView,
    type SplitLayout
} from '@ruimte/contracts';
import { activateTab, closeTab, locateView, replaceViewId } from '@/layout/split';
import { crossMoveHistory, nextId } from '@/state/canvas-model';
import type { DocumentState } from '@/state/document';
import { centerOfView, withRenamedNode, type DocumentKit } from '@/state/document-model';
import { canvasPatchBetween, movedItemsOf, withMovedItemsBack, type CrossMove, type MovedItems } from '@/state/moved-items';
import { defaultNodeSize, machineNodeSizes } from '@/state/node-size';

/*
 * A view that became a node leaves the grid with the list: the cell it stood in takes the canvas,
 * or, when the canvas stands in a cell already, that cell takes the focus. Null when it stood nowhere.
 */
function layoutWithCanvasFor(layout: SplitLayout, viewId: string, canvasViewId: string): SplitLayout | null {
    if (locateView(layout, viewId) === null) {
        return null;
    }
    if (locateView(layout, canvasViewId) === null) {
        return activateTab(replaceViewId(layout, viewId, canvasViewId), canvasViewId);
    }
    const without = closeTab(layout, viewId);
    return without === null ? null : activateTab(without, canvasViewId);
}

/* A canvas on screen is its editor, which would otherwise write the canvas back as it was; it keeps its camera. */
function reloadShownCanvas(peers: DocumentKit['peers'], views: readonly ProjectView[], viewId: string): void {
    const editor = peers.canvases.peek(viewId);
    if (!editor) {
        return;
    }
    const after = views.find((view) => view.id === viewId);
    editor.getState().loadView(after && isCanvasView(after) ? after : null, { camera: editor.getState().viewCamera(), focusedNodeId: null });
}

function canvasHolding(views: readonly ProjectView[], nodeId: string): ProjectCanvasView | undefined {
    return views.filter(isCanvasView).find((view) => view.nodes.some((node) => node.id === nodeId));
}

function canvasIn(views: readonly ProjectView[], viewId: string): ProjectCanvasView | null {
    const view = views.find((candidate) => candidate.id === viewId);
    return view && isCanvasView(view) ? view : null;
}

/*
 * The canvases on screen among `viewIds` take in what changed on them as another writer's change,
 * in the order given. Their history stays, without what left, and their cameras stay where they are.
 * Never a load: that would empty the history and, for a moment, drop every node of the canvas.
 */
function takeIntoEditors(peers: DocumentKit['peers'], before: readonly ProjectView[], after: readonly ProjectView[], viewIds: readonly string[]): void {
    for (const viewId of viewIds) {
        const editor = peers.canvases.peek(viewId);
        const was = canvasIn(before, viewId);
        const now = canvasIn(after, viewId);
        if (editor && editor.getState().viewId === viewId && was !== null && now !== null) {
            editor.getState().applyExternal(canvasPatchBetween(was, now));
        }
    }
}

/* The history of a canvas on screen takes a step of a move between canvases; false for a canvas in no cell, which has no history. */
function stepInHistory(peers: DocumentKit['peers'], viewId: string, id: string, step: Parameters<typeof crossMoveHistory>[2]): boolean {
    const editor = peers.canvases.peek(viewId);
    if (!editor || editor.getState().viewId !== viewId) {
        return false;
    }
    editor.setState(crossMoveHistory(editor.getState(), id, step));
    return true;
}

/* Whether a canvas on screen has the step of a move in its past. */
function holdsStep(peers: DocumentKit['peers'], viewId: string, id: string): boolean {
    const editor = peers.canvases.peek(viewId);

    return editor !== null && editor.getState().viewId === viewId && editor.getState().past.some((step) => step.crossMove === id);
}

function canvasesOf(move: CrossMove): string[] {
    return [move.moved.sourceViewId, move.moved.targetViewId];
}

/* The moves without the ones taken back that no future names any more (a newer change cleared it): those can never be made again. */
function stillRedoable(peers: DocumentKit['peers'], moves: readonly CrossMove[]): CrossMove[] {
    const redoable = new Set(peers.canvases.live().flatMap(([, editor]) => editor.getState().future.flatMap((step) => step.crossMove ?? [])));

    return moves.filter((move) => !move.undone || redoable.has(move.id));
}

export function createDocumentNodesSlice({
    set,
    get,
    peers,
    commit,
    write
}: DocumentKit): Pick<
    DocumentState,
    | 'moveNodeToView'
    | 'moveItemsToView'
    | 'restoreMovedItems'
    | 'noteCrossMove'
    | 'noteCrossMoveLanded'
    | 'noteCrossMoveUndone'
    | 'forgetCrossMove'
    | 'renameNodeOnView'
    | 'updateStandalone'
    | 'openAsView'
    | 'putOnCanvas'
> {
    /*
     * One write of the whole list, then the editors: the target takes the items before the source lets
     * them go. The project reads a canvas on screen from its editor, so an id is never missing from both
     * and nothing that watches the nodes reads a moved session as closed.
     */
    const moveItemsToView: DocumentState['moveItemsToView'] = (sourceViewId, ids, target, offset) => {
        const views = get().exportViews();
        const move = withItemsOnView(views, sourceViewId, ids, target, offset);
        const moved = move === null ? null : movedItemsOf(views, move);
        if (move === null || moved === null) {
            return null;
        }
        write(move.views);
        takeIntoEditors(peers, views, move.views, [move.targetViewId, sourceViewId]);
        return moved;
    };

    return {
        moveNodeToView(nodeId, viewId) {
            const state = get();
            const source = canvasHolding(state.exportViews(), nodeId);
            const node = source?.nodes.find((candidate) => candidate.id === nodeId);
            if (!source || !node) {
                return null;
            }

            const at = centerOfView(viewId, state.viewLocal[viewId], node, peers);

            return moveItemsToView(source.id, [nodeId], { viewId }, at === null ? { x: 0, y: 0 } : { x: at.x - node.x, y: at.y - node.y });
        },

        moveItemsToView,

        restoreMovedItems(moved: MovedItems) {
            const views = get().exportViews();
            const back = withMovedItemsBack(views, moved);
            if ('stale' in back) {
                return { restored: false, reason: back.stale };
            }
            write(back.views);
            // The way there, reversed: the source takes the items back before the target lets them go.
            takeIntoEditors(peers, views, back.views, [moved.sourceViewId, moved.targetViewId]);
            // A canvas made for the move goes with it, unless something else was put on it since.
            if (moved.created && back.empty) {
                get().deleteView(moved.targetViewId);
            }
            return { restored: true };
        },

        noteCrossMove(made, id) {
            const again = id === undefined ? undefined : get().crossMoves.find((move) => move.id === id);
            const move: CrossMove = { ...made, id: again?.id ?? nextId('move'), undone: false, unheld: [] };
            move.unheld = canvasesOf(move).filter((viewId) => !stepInHistory(peers, viewId, move.id, again === undefined ? 'made' : 'redone'));
            // The newest move is last, also one made again: it is the first its canvases take back.
            set((state) => ({ crossMoves: [...stillRedoable(peers, state.crossMoves).filter((known) => known.id !== move.id), move] }));
            return move.id;
        },

        noteCrossMoveLanded(id) {
            const move = get().crossMoves.find((known) => known.id === id);
            if (move === undefined) {
                return;
            }
            for (const viewId of canvasesOf(move)) {
                stepInHistory(peers, viewId, id, 'landed');
            }
            // A canvas that left its cell while the save was out took its step along, so it is noted like one that never stood in a cell.
            const unheld = canvasesOf(move).filter((viewId) => !holdsStep(peers, viewId, id));
            set((state) => ({ crossMoves: stillRedoable(peers, state.crossMoves).map((known) => (known.id === id ? { ...known, unheld } : known)) }));
        },

        noteCrossMoveUndone(id) {
            const move = get().crossMoves.find((known) => known.id === id);
            if (move === undefined) {
                return;
            }
            for (const viewId of canvasesOf(move)) {
                stepInHistory(peers, viewId, id, 'undone');
            }
            set((state) => ({ crossMoves: state.crossMoves.map((known) => (known.id === id ? { ...known, undone: true, unheld: [] } : known)) }));
        },

        forgetCrossMove(id) {
            // Every canvas on screen, since a step may outlive the note of its move.
            for (const [viewId] of peers.canvases.live()) {
                stepInHistory(peers, viewId, id, 'dropped');
            }
            if (get().crossMoves.some((known) => known.id === id)) {
                set((state) => ({ crossMoves: state.crossMoves.filter((known) => known.id !== id) }));
            }
        },

        renameNodeOnView(viewId, nodeId, title, source = 'user') {
            const editor = peers.canvases.peek(viewId);
            if (editor) {
                editor.getState().renameNode(nodeId, title, source);
                return;
            }
            write(withRenamedNode(get().views, viewId, nodeId, title, source));
        },

        updateStandalone(id, patch) {
            const { url: _url, artifact: _artifact, ...chatPatch } = patch;
            set((state) => ({
                views: state.views.map((view) => {
                    // A later chat of a design view keeps what it carries in the view's list of chats.
                    if (view.id !== id && isDesignView(view) && designNodeChats(view).some((chat) => chat.id === id)) {
                        return {
                            ...view,
                            chats: mapDesignChats(view.chats ?? [], (chat) => (chat.id === id ? { ...chat, node: { ...chat.node, ...chatPatch } } : chat))
                        };
                    }
                    if (view.id !== id) {
                        return view;
                    }
                    if (view.kind === 'artifact') {
                        return patch.artifact === undefined ? view : { ...view, node: { ...view.node, artifact: patch.artifact } };
                    }
                    if (!isSessionView(view)) {
                        return view;
                    }
                    if (view.kind === 'browser') {
                        return patch.url === undefined ? view : { ...view, url: patch.url };
                    }
                    if (view.kind === 'device') {
                        return view;
                    }
                    const { url: _url, ...node } = patch;
                    return { ...view, node: { ...view.node, ...node } };
                }),
                edits: state.edits + 1
            }));
        },

        openAsView(nodeId) {
            const views = get().exportViews();
            const source = canvasHolding(views, nodeId);
            const promoted = withNodeAsView(views, nodeId);
            if (promoted === null || !source) {
                return null;
            }
            write(promoted.views);
            reloadShownCanvas(peers, promoted.views, source.id);
            get().setActiveView(promoted.view.id);
            return promoted.view.id;
        },

        putOnCanvas(viewId, canvasViewId) {
            const state = get();
            const views = state.exportViews();
            const source = views.find((view) => view.id === viewId);
            // A design lands as a design node, the size of its own kind and not of the chat it holds.
            const size = source && isSessionView(source) ? defaultNodeSize(source.kind === 'design' ? 'design' : sessionKindOfView(source)) : { w: 0, h: 0 };
            const at = centerOfView(canvasViewId, state.viewLocal[canvasViewId], size, peers) ?? { x: 0, y: 0 };
            const landed = withViewAsNode(views, viewId, canvasViewId, at, machineNodeSizes());
            if (landed === null) {
                return false;
            }
            const { views: next, node } = landed;
            const { [viewId]: _gone, ...viewLocal } = state.viewLocal;
            // The canvas on screen takes the node before the view goes: the project reads its nodes there, and a
            // chat in neither place for a moment reads as closed, which ends it on the machine.
            reloadShownCanvas(peers, next, canvasViewId);
            set({ views: next, viewLocal, edits: state.edits + 1 });
            const layout = state.layout === null ? null : layoutWithCanvasFor(state.layout, viewId, canvasViewId);
            if (layout !== null) {
                commit(layout);
            } else {
                get().setActiveView(canvasViewId);
            }
            const editor = peers.canvases.peek(canvasViewId);
            editor?.getState().select([node.id]);
            editor?.getState().goToNode(node.id);
            return true;
        }
    };
}
