import { isCanvasView, type ProjectView } from '@ruimte/contracts';
import type { CaptureAim } from '@/capture/types';
import { useDocument, viewOfNode } from '@/state/document';
import { nodesOfView } from '@/state/view-nodes';

/* What a page of a browser, known by its node or view id, is to the picker: its node on a canvas, or its own view. */
export function aimOfPage(id: string): CaptureAim | null {
    const { views } = useDocument.getState();

    if (views.some((view) => view.id === id && !isCanvasView(view))) {
        return { kind: 'view', viewId: id };
    }

    const view = viewOfNode(views, nodesOfView, id);

    return view === null ? null : { kind: 'node', viewId: view.id, nodeId: id };
}

function nodeOf(aim: CaptureAim): { kind: string; w: number } | null {
    if (aim.kind !== 'node') {
        return null;
    }

    const view: ProjectView | undefined = useDocument.getState().views.find((candidate) => candidate.id === aim.viewId);

    return view === undefined ? null : (nodesOfView(view).find((node) => node.id === aim.nodeId) ?? null);
}

/* A browser node's page, which a shell that only photographs pages still takes a picture of. */
export function aimIsPage(aim: CaptureAim): boolean {
    if (aim.kind === 'view') {
        return useDocument.getState().views.find((view) => view.id === aim.viewId)?.kind === 'browser';
    }

    return nodeOf(aim)?.kind === 'browser';
}

/*
 * How much smaller than laid out a node is drawn now: its drawn width over its own. A node on a canvas
 * zoomed out records at its own size but softer, so the picker suggests zooming in. One for anything else.
 */
export function drawnScaleOf(aim: CaptureAim, drawn: DOMRect | null): number {
    const node = nodeOf(aim);

    if (node === null || drawn === null || node.w <= 0) {
        return 1;
    }

    return drawn.width / node.w;
}

export function sameAim(a: CaptureAim | null, b: CaptureAim | null): boolean {
    if (a === null || b === null) {
        return a === b;
    }

    if (a.kind === 'window' || b.kind === 'window') {
        return a.kind === b.kind;
    }

    if (a.kind === 'view' || b.kind === 'view') {
        return a.kind === b.kind && a.viewId === b.viewId;
    }

    return a.viewId === b.viewId && a.nodeId === b.nodeId;
}
