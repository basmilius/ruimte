import { GROUP_HEADER_PX } from '@/state/canvas-model';

// The browser toolbar sits under the frame's header, both above the page.
export const TOOLBAR_PX = 37;
const NODE_BORDER_PX = 1;

interface NodeBox {
    x: number;
    y: number;
    w: number;
    h: number;
}

interface Camera {
    x: number;
    y: number;
    zoom: number;
}

/* Where the parking layer puts a page of a node on a canvas, against the cell it stands in. */
export interface PagePlace {
    /* The page's corner in the node, in canvas units, which the holes for nodes on top are measured from. */
    pageLeft: number;

    pageTop: number;

    /* Where the host goes in the cell, the camera applied. */
    left: number;

    top: number;

    /* The page as laid out, before the camera's scale: what the guest renders at and a recording is sized from. */
    width: number;

    height: number;
}

/*
 * The page leaves the node's border and the bars above it uncovered, and only the host is scaled by the
 * camera, so the page's own size never depends on the zoom.
 */
export function canvasPagePlace(node: NodeBox, camera: Camera): PagePlace {
    const pageLeft = node.x + NODE_BORDER_PX;
    const pageTop = node.y + NODE_BORDER_PX + GROUP_HEADER_PX + TOOLBAR_PX;

    return {
        pageLeft,
        pageTop,
        left: camera.x + pageLeft * camera.zoom,
        top: camera.y + pageTop * camera.zoom,
        width: Math.max(1, node.w - NODE_BORDER_PX * 2),
        height: Math.max(1, node.h - NODE_BORDER_PX * 2 - GROUP_HEADER_PX - TOOLBAR_PX)
    };
}

/* A maximized node fills its cell at actual size under its header and toolbar. */
export function maximizedPageHeight(cellHeight: number): number {
    return Math.max(1, cellHeight - GROUP_HEADER_PX - TOOLBAR_PX);
}
