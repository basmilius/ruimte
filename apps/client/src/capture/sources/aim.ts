import { DEFAULT_TITLES, type ProjectView } from '@ruimte/contracts';
import { browserDisplayTitle } from '@/browser/title';
import { drawnFrameOf } from '@/canvas-model/bold-frame';
import type { CaptureAim } from '@/capture/types';
import { useBrowser } from '@/clients/browser/registry';
import { cellElement } from '@/layout/cell-rects';
import { shownViewIdsIn } from '@/layout/split';
import { liveCanvas, maximizedNodeOf, type CanvasState } from '@/state/canvas';
import { currentEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { useFiles } from '@/state/files';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { stackingOrder } from '@/surface/canvas/stacking';
import { looseTabLabel } from '@/surface/panels/tab-label';

/*
 * What a person points at in the picker, worked out from the layout and the canvases rather than from
 * the element under the mouse: the picker lies over the whole window, and a page parked over the canvas
 * takes no pointer, so neither would be found under it.
 */

export interface Box {
    x: number;
    y: number;
    width: number;
    height: number;
}

type AimCanvas = Pick<CanvasState, 'nodes' | 'order' | 'hidden' | 'maximizedId' | 'camera'>;

/* What the aim reads of the window, so a test can lay one out without a DOM. */
export interface AimWorld {
    windowSize(): { width: number; height: number };

    /* The views in front of each cell, with where the cell's body stands in the window. */
    cells(): { viewId: string; box: Box }[];

    canvas(viewId: string): AimCanvas | null;
    view(viewId: string): ProjectView | undefined;
    /* What a loose tab is called, such as a file or a diff, which is no view of the project; null when there is none. */
    looseLabel(viewId: string): string | null;

    projectName(): string | null;

    /* The title the page of a browser node or view shows, and whether its load failed. */
    page(id: string): { title: string; failed: boolean } | undefined;
}

export const liveWorld: AimWorld = {
    windowSize: () => ({ width: window.innerWidth, height: window.innerHeight }),
    cells: () => {
        const { layout } = useDocument.getState();

        return (layout === null ? [] : shownViewIdsIn(layout)).flatMap((viewId) => {
            const element = cellElement(viewId);

            if (element === null) {
                return [];
            }

            const rect = element.getBoundingClientRect();

            return [{ viewId, box: { x: rect.left, y: rect.top, width: rect.width, height: rect.height } }];
        });
    },
    canvas: (viewId) => liveCanvas(viewId),
    view: (viewId) => useDocument.getState().views.find((view) => view.id === viewId),
    looseLabel: (viewId) => {
        const tab = useFiles.getState().tabs.find((entry) => entry.key === viewId);

        return tab === undefined ? null : looseTabLabel(tab);
    },
    projectName: () => useProject.getState().current?.name ?? null,
    page: (id) => {
        const row = useBrowser.getState().byKey[endpointKey(currentEndpointId(), id)];

        return row === undefined ? undefined : { title: row.title, failed: row.error !== null && row.error !== undefined };
    }
};

function contains(box: Box, x: number, y: number): boolean {
    return x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;
}

function intersect(first: Box, second: Box): Box | null {
    const x = Math.max(first.x, second.x);
    const y = Math.max(first.y, second.y);
    const right = Math.min(first.x + first.width, second.x + second.width);
    const bottom = Math.min(first.y + first.height, second.y + second.height);

    return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

/*
 * Whether a node can be aimed at: drawn, with content of its own. A group is a frame under nodes that
 * are not inside it in the page, and a folded node is only its header.
 */
function aimable(canvas: AimCanvas, nodeId: string): boolean {
    const node = canvas.nodes[nodeId];

    return node !== undefined && node.kind !== 'group' && node.collapsed !== true && !canvas.hidden.has(nodeId);
}

/* Where a node is drawn in the window, the camera applied; a maximized node fills its cell. */
function nodeBox(canvas: AimCanvas, nodeId: string, cell: Box): Box | null {
    const maximized = maximizedNodeOf(canvas);

    if (maximized !== null) {
        return maximized === nodeId ? cell : null;
    }

    const node = canvas.nodes[nodeId];

    if (node === undefined) {
        return null;
    }

    const { camera } = canvas;
    const frame = drawnFrameOf(node);

    return {
        x: cell.x + camera.x + frame.x * camera.zoom,
        y: cell.y + camera.y + frame.y * camera.zoom,
        width: frame.w * camera.zoom,
        height: frame.h * camera.zoom
    };
}

/* The node at a point of a cell, the one painted on top first. */
function nodeAt(canvas: AimCanvas, cell: Box, x: number, y: number): string | null {
    const maximized = maximizedNodeOf(canvas);

    if (maximized !== null) {
        return aimable(canvas, maximized) ? maximized : null;
    }

    const stacking = stackingOrder(canvas.nodes, canvas.order);
    let best: string | null = null;

    for (const id of canvas.order) {
        if (!aimable(canvas, id)) {
            continue;
        }

        const box = nodeBox(canvas, id, cell);

        if (box !== null && contains(box, x, y) && (best === null || (stacking[id] ?? 0) > (stacking[best] ?? 0))) {
            best = id;
        }
    }

    return best;
}

/* What lies under a point of the window: a node on a canvas, else the view of the cell, else the window. */
export function aimAtPoint(x: number, y: number, world: AimWorld = liveWorld): CaptureAim {
    const cell = world.cells().find((candidate) => contains(candidate.box, x, y));

    if (cell === undefined) {
        return { kind: 'window' };
    }

    const canvas = world.canvas(cell.viewId);
    const nodeId = canvas === null ? null : nodeAt(canvas, cell.box, x, y);

    return nodeId === null ? { kind: 'view', viewId: cell.viewId } : { kind: 'node', viewId: cell.viewId, nodeId };
}

/*
 * Where an aim stands in the window, cut to what shows of it: a node half past the edge of its cell is
 * marked and captured as far as it shows. Null for an aim that is not on screen.
 */
export function aimBox(aim: CaptureAim, world: AimWorld = liveWorld): Box | null {
    const { width, height } = world.windowSize();
    const whole = { x: 0, y: 0, width, height };

    if (aim.kind === 'window') {
        return whole;
    }

    const cell = world.cells().find((candidate) => candidate.viewId === aim.viewId);

    if (cell === undefined) {
        return null;
    }

    if (aim.kind === 'view') {
        return intersect(cell.box, whole);
    }

    const canvas = world.canvas(aim.viewId);

    if (canvas === null || !aimable(canvas, aim.nodeId)) {
        return null;
    }

    const box = nodeBox(canvas, aim.nodeId, cell.box);

    return box === null ? null : intersect(box, intersect(cell.box, whole) ?? cell.box);
}

/* How much larger than laid out an aim is drawn: the camera's zoom for a node on its canvas, else 1. */
export function aimZoom(aim: CaptureAim, world: AimWorld = liveWorld): number {
    const canvas = aim.kind === 'node' ? world.canvas(aim.viewId) : null;

    return canvas === null || maximizedNodeOf(canvas) !== null ? 1 : canvas.camera.zoom;
}

/* The marking in the picker. */
export function aimRect(aim: CaptureAim): DOMRect | null {
    const box = aimBox(aim);

    return box === null ? null : new DOMRect(box.x, box.y, box.width, box.height);
}

function viewLabel(view: ProjectView, world: AimWorld): string {
    if (view.kind !== 'browser') {
        return view.name ?? 'Ruimte';
    }

    const page = world.page(view.id);

    return browserDisplayTitle(view.name ?? '', 'titleSource' in view ? view.titleSource : undefined, page?.title, page?.failed);
}

/* What the controls and the file call an aim: the project for the window, else the view's or the node's own title. */
export function labelOf(aim: CaptureAim, world: AimWorld = liveWorld): string {
    if (aim.kind === 'window') {
        return world.projectName() ?? 'Ruimte';
    }

    const view = world.view(aim.viewId);

    if (aim.kind === 'view') {
        return view === undefined ? (world.looseLabel(aim.viewId) ?? 'Ruimte') : viewLabel(view, world);
    }

    const node = world.canvas(aim.viewId)?.nodes[aim.nodeId];

    if (node === undefined) {
        return view === undefined ? 'Ruimte' : viewLabel(view, world);
    }

    if (node.kind === 'browser') {
        const page = world.page(node.id);

        return browserDisplayTitle(node.title, node.titleSource, page?.title, page?.failed);
    }

    if (node.title.trim() !== '') {
        return node.title;
    }

    return node.kind === 'unknown' ? 'Ruimte' : DEFAULT_TITLES[node.kind];
}
