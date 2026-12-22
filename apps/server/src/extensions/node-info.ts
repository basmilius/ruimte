import {
    canvasGroupItems,
    hiddenIds,
    isCanvasView,
    isHiddenCanvasView,
    isNodeAccent,
    type ProjectCanvasView,
    type ProjectContent,
    type ProjectNode,
    type ProjectView
} from '@ruimte/contracts';
import type { NodeInfo, ViewInfo } from '../../../../packages/extension/project';
import { containersOf } from '../canvas/placement.ts';

/* The canvases an extension reaches: every one but the canvas kept for the nodes of another machine. */
export function canvasesOf({ views }: Pick<ProjectContent, 'views'>): ProjectCanvasView[] {
    return views.filter((view): view is ProjectCanvasView => isCanvasView(view) && !isHiddenCanvasView(view));
}

export function canvasHolding(content: Pick<ProjectContent, 'views'>, nodeId: string): ProjectCanvasView | null {
    return canvasesOf(content).find((canvas) => canvas.nodes.some((node) => node.id === nodeId)) ?? null;
}

function linksOf(canvas: ProjectCanvasView): Map<string, Set<string>> {
    const links = new Map<string, Set<string>>();
    const add = (one: string, other: string): void => void links.set(one, (links.get(one) ?? new Set()).add(other));

    for (const edge of canvas.edges) {
        add(edge.from, edge.to);
        add(edge.to, edge.from);
    }

    return links;
}

/* The nodes of a canvas as `client/` tells of them, without the agent and the machine only a client knows. */
export function nodeInfosOf(canvas: ProjectCanvasView): NodeInfo[] {
    const groups = containersOf(canvas.nodes);
    const hidden = hiddenIds(canvas.nodes, canvasGroupItems(canvas));
    const links = linksOf(canvas);

    return canvas.nodes.map((node: ProjectNode) => {
        const raw = node.raw as { kind?: unknown; extension?: unknown; type?: unknown } | undefined;

        return {
            id: node.id,
            kind: raw?.kind === 'extension' ? 'extension' : node.kind,
            title: node.title,
            color: isNodeAccent(node.accent) ? node.accent : null,
            bounds: { x: node.x, y: node.y, width: node.w, height: node.h },
            groupId: groups.get(node.id)?.id ?? null,
            hidden: hidden.has(node.id),
            viewId: canvas.id,
            machine: null,
            linkedTo: [...(links.get(node.id) ?? [])],
            ...(node.path === undefined ? {} : { path: node.path }),
            ...(node.url === undefined ? {} : { url: node.url }),
            ...(typeof raw?.extension === 'string' && typeof raw.type === 'string' ? { extension: { id: raw.extension, type: raw.type } } : {})
        };
    });
}

/* A view as an extension is told of it: an extension's own view is `extension`, as its nodes are. */
export function viewInfoOf(view: ProjectView): ViewInfo {
    return { id: view.id, kind: view.kind, name: view.name ?? '' };
}
