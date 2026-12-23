import type { CanvasState } from '@/state/canvas';
import {
    hiddenIn,
    patchSnapshot,
    remember,
    snapshotOf,
    type CanvasGet,
    type CanvasNode,
    type CanvasSet,
    type MoveUnderWay,
    type Snapshot
} from '@/state/canvas-model';
import { finishLoad } from '@/state/editors';
import type { CanvasPatch } from './canvas-model';

/* Spread over what the editor holds, so what only lives here (a browser's status) stays. */
function mergedIn<T extends { id: string }>(held: Record<string, T>, removed: readonly string[], arrived: readonly T[]): Record<string, T> {
    const next = { ...held };
    for (const id of removed) {
        delete next[id];
    }
    for (const item of arrived) {
        const known = next[item.id];
        next[item.id] = known ? { ...known, ...item } : item;
    }
    return next;
}

/* `held` in the order given; what the order does not name follows, as it stood. */
function inOrder<T>(held: Record<string, T>, order: readonly string[] | undefined): Record<string, T> {
    if (order === undefined) {
        return held;
    }
    return { ...Object.fromEntries(order.flatMap((id) => (held[id] === undefined ? [] : [[id, held[id]]]))), ...held };
}

type History = Pick<CanvasState, 'past' | 'future' | 'gapMove' | 'moveUnderWay'>;

/* The history with another writer's additions and deletions taken into every step of it, the moves under way included. */
function patchedHistory(s: History, arrived: CanvasPatch, groups: CanvasPatch['nodes']): History {
    const patched = (snapshot: Snapshot): Snapshot => patchSnapshot(snapshot, arrived, groups);
    const past = s.past.map(patched);
    const move = s.moveUnderWay;
    const own = move === null ? -1 : s.past.indexOf(move.step);

    return {
        past,
        future: s.future.map(patched),
        gapMove: s.gapMove === null ? null : { ...s.gapMove, snapshot: patched(s.gapMove.snapshot) },
        // The move's step stays the object `past` holds, which is how taking the move back knows that step is still its own.
        moveUnderWay: move === null ? null : { ...move, step: own === -1 ? patched(move.step) : past[own]!, future: move.future.map(patched) }
    };
}

/* The move under way, picking up what it carries where the other side has put it since. */
function pickedUpThere(move: MoveUnderWay | null, placed: CanvasPatch['placedThere']): MoveUnderWay | null {
    const carried = Object.entries(placed ?? {}).filter(([id]) => move?.origins[id] !== undefined);

    return move === null || carried.length === 0 ? move : { ...move, origins: { ...move.origins, ...Object.fromEntries(carried) } };
}

export function createCanvasContentSlice(
    set: CanvasSet,
    get: CanvasGet
): Pick<CanvasState, 'loadView' | 'applyExternal' | 'exportContent' | 'asOneStep' | 'undo' | 'redo'> {
    return {
        loadView(view, local) {
            const nodes = view ? Object.fromEntries(view.nodes.map((node) => [node.id, node])) : {};
            const texts = view ? Object.fromEntries(view.texts.map((text) => [text.id, text])) : {};
            const lines = Object.fromEntries((view?.lines ?? []).map((line) => [line.id, line]));
            set({
                loading: true,
                viewId: view?.id ?? null,
                nodes,
                order: view ? view.nodes.map((node) => node.id) : [],
                texts,
                lines,
                linesPresent: view?.lines !== undefined,
                lineTool: null,
                edges: view?.edges ?? [],
                layouts: view?.layouts ?? [],
                linkDraft: null,
                hidden: hiddenIn(nodes, texts, lines),
                selection: [],
                bodyFocusId: null,
                maximizedId: null,
                editingTextId: null,
                resizing: null,
                resizeHomes: null,
                navigationId: null,
                gapMove: null,
                moveUnderWay: null,
                panning: false,
                gesturing: false,
                past: [],
                future: [],
                pendingCamera: null,
                // A reload in place hands over no locks and keeps the ones it has.
                ...(local?.locks ? { locks: local.locks } : {})
            });
            finishLoad(set, get, local);
        },
        applyExternal(patch) {
            set((s) => {
                const arrived: CanvasPatch = {
                    ...patch,
                    nodes: patch.nodes.filter((node) => s.nodes[node.id] === undefined),
                    texts: patch.texts.filter((text) => s.texts[text.id] === undefined),
                    lines: patch.lines?.filter((line) => s.lines[line.id] === undefined),
                    edges: patch.edges.filter((edge) => !s.edges.some((held) => held.id === edge.id))
                };
                const reshapes =
                    arrived.nodes.length + arrived.texts.length + arrived.edges.length + (arrived.lines?.length ?? 0) > 0 ||
                    patch.removed.nodes.length + patch.removed.texts.length + patch.removed.edges.length + (patch.removed.lines?.length ?? 0) > 0;
                const gone = new Set([...patch.removed.nodes, ...patch.removed.texts, ...patch.removed.edges, ...(patch.removed.lines ?? [])]);
                const lines = inOrder(mergedIn(s.lines, patch.removed.lines ?? [], patch.lines ?? []), patch.orderOf?.lines);
                const nodes: Record<string, CanvasNode> = mergedIn(s.nodes, patch.removed.nodes, patch.nodes);
                const texts = inOrder(mergedIn(s.texts, patch.removed.texts, patch.texts), patch.orderOf?.texts);
                const arriving = new Map(patch.edges.map((edge) => [edge.id, edge]));
                const edges = s.edges
                    .filter((edge) => !gone.has(edge.id))
                    .map((edge) => (arriving.has(edge.id) ? { ...edge, ...arriving.get(edge.id)! } : edge));
                const present = new Set(edges.map((edge) => edge.id));
                edges.push(...patch.edges.filter((edge) => !present.has(edge.id)));
                if (patch.orderOf !== undefined) {
                    const rank = new Map(patch.orderOf.edges.map((id, i) => [id, i]));
                    const last = rank.size;
                    edges.sort((left, right) => (rank.get(left.id) ?? last) - (rank.get(right.id) ?? last));
                }
                const hidden = hiddenIn(nodes, texts, lines);
                const lost = (id: string | null | undefined): boolean => id !== null && id !== undefined && gone.has(id);
                const moveUnderWay = pickedUpThere(s.moveUnderWay, patch.placedThere);
                return {
                    merging: true,
                    nodes,
                    order: patch.order.filter((id) => nodes[id] !== undefined),
                    texts,
                    lines,
                    linesPresent: s.linesPresent || (patch.lines?.length ?? 0) > 0,
                    edges,
                    layouts: patch.layouts ?? s.layouts,
                    hidden,
                    ...(reshapes ? patchedHistory({ ...s, moveUnderWay }, arrived, patch.nodes) : { moveUnderWay }),
                    ...(gone.size === 0
                        ? {}
                        : {
                              selection: s.selection.filter((id) => !gone.has(id) && !hidden.has(id)),
                              bodyFocusId: lost(s.bodyFocusId) ? null : s.bodyFocusId,
                              // A node that went to another canvas takes the full screen it had along with it.
                              maximizedId: lost(s.maximizedId) ? null : s.maximizedId,
                              editingTextId: lost(s.editingTextId) ? null : s.editingTextId,
                              resizing: lost(s.resizing) ? null : s.resizing,
                              resizeHomes: lost(s.resizing) ? null : s.resizeHomes,
                              linkDraft: lost(s.linkDraft?.from) ? null : s.linkDraft
                          })
                };
            });
            set({ merging: false });
        },
        exportContent() {
            const { nodes, order, texts, edges, layouts, lines } = get();
            return {
                // A save never stops on an id in the order without a node: it would lose every other change.
                nodes: order.flatMap((id) => (nodes[id] === undefined ? [] : [nodes[id]])).map(({ status: _status, ...node }) => node),
                texts: Object.values(texts),
                edges,
                ...(get().linesPresent || Object.keys(lines).length > 0 ? { lines: Object.values(lines) } : {}),
                layouts
            };
        },
        asOneStep(change) {
            const before = get();

            change();

            const after = get();

            if ((['nodes', 'order', 'texts', 'lines', 'edges', 'layouts'] as const).some((part) => after[part] !== before[part])) {
                set(remember(before));
            }
        },
        undo() {
            const s = get();
            if (s.gapMove !== null) {
                return;
            }
            const step = s.past.at(-1);
            if (!step) {
                return;
            }
            // The mark of a move between canvases belongs to the step, never to the canvas it puts back.
            const { crossMove: _crossMove, emptiedBy: _emptiedBy, ...previous } = step;
            set({
                ...previous,
                lines: previous.lines ?? {},
                hidden: hiddenIn(previous.nodes, previous.texts, previous.lines),
                past: s.past.slice(0, -1),
                future: [snapshotOf(s), ...s.future],
                selection: [],
                bodyFocusId: null
            });
        },
        redo() {
            const s = get();
            if (s.gapMove !== null) {
                return;
            }
            const step = s.future[0];
            if (!step) {
                return;
            }
            const { crossMove: _crossMove, emptiedBy: _emptiedBy, ...next } = step;
            set({
                ...next,
                lines: next.lines ?? {},
                hidden: hiddenIn(next.nodes, next.texts, next.lines),
                past: [...s.past, snapshotOf(s)],
                future: s.future.slice(1),
                selection: [],
                bodyFocusId: null
            });
        }
    };
}
