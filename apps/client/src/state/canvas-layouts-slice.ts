import type { ProjectLayout } from '@ruimte/contracts';
import type { CanvasState } from '@/state/canvas';
import { COLLAPSED_NODE_PX, remember, type CanvasGet, type CanvasNode, type CanvasSet } from '@/state/canvas-model';

/* Items the layout never saw stay where they are; nothing is added or removed. */
function placed<T, P>(items: Record<string, T>, places: Record<string, P>, put: (item: T, place: P) => T): Record<string, T> {
    const next = { ...items };
    for (const [id, place] of Object.entries(places)) {
        if (next[id]) {
            next[id] = put(next[id], place);
        }
    }
    return next;
}

/* The height of a layout is the one a node opens to, so a folded node keeps its header and stays folded. */
function placedNode(node: CanvasNode, place: ProjectLayout['nodes'][string]): CanvasNode {
    const { h, ...rest } = place;
    if (h <= COLLAPSED_NODE_PX) {
        // An older version stored the header of a node that was folded, which says nothing of the height it opens to.
        return { ...node, ...rest };
    }
    return node.collapsed ? { ...node, ...rest, expandedHeight: h } : { ...node, ...place };
}

export function createCanvasLayoutsSlice(set: CanvasSet, get: CanvasGet): Pick<CanvasState, 'saveLayout' | 'putLayout' | 'applyLayout' | 'deleteLayout'> {
    return {
        saveLayout(name) {
            const s = get();
            const layout: ProjectLayout = {
                name,
                nodes: Object.fromEntries(
                    Object.values(s.nodes).map((node) => [
                        node.id,
                        { x: node.x, y: node.y, w: node.w, h: node.collapsed ? (node.expandedHeight ?? node.h) : node.h }
                    ])
                ),
                texts: Object.fromEntries(Object.values(s.texts).map((text) => [text.id, { x: text.x, y: text.y }]))
            };
            get().putLayout(layout);
        },
        putLayout(layout) {
            set((s) => ({ layouts: [...s.layouts.filter((entry) => entry.name !== layout.name), layout] }));
        },
        applyLayout(name) {
            const s = get();
            const layout = s.layouts.find((entry) => entry.name === name);
            if (!layout) {
                return;
            }
            set({
                nodes: placed(s.nodes, layout.nodes, placedNode),
                texts: placed(s.texts, layout.texts, (text, place) => ({ ...text, ...place })),
                ...remember(s)
            });
        },
        deleteLayout(name) {
            set((s) => ({ layouts: s.layouts.filter((entry) => entry.name !== name) }));
        }
    };
}
