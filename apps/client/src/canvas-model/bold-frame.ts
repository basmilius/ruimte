import { accentStrengthOf } from '@ruimte/contracts';
import type { Rect } from '@/canvas-model/math';

/*
 * The frame of a bold node (`.node-bold` in `styles.css`) stands this far outside the node on every side, and is 4px with
 * the place of the usual border. So what stands in the node keeps every pixel in either strength, as it does with a
 * selection ring around it.
 */
export const BOLD_FRAME_PX = 3;

export function boldFrameOf({ x, y, w, h }: Rect): Rect {
    return { x: x - BOLD_FRAME_PX, y: y - BOLD_FRAME_PX, w: w + BOLD_FRAME_PX * 2, h: h + BOLD_FRAME_PX * 2 };
}

/* Where a node is seen to end: at the frame of a bold one, else at its own edge. */
export function drawnFrameOf(node: Rect & { kind: string; accent?: string; accentStrength?: string }): Rect {
    return accentStrengthOf(node) === 'bold' ? boldFrameOf(node) : node;
}

/* Per step of `boldFrameStep`: of the canvas between that frame and the selection ring, or a blue ring would drown in a blue frame. */
export const BOLD_RING_GAPS_PX = [2, 2, 5, 8, 13] as const;

/* Per step: how far the frame grows inward over the content. */
export const BOLD_FRAME_INSETS_PX = [0, 2, 5, 10, 17] as const;

/* Below each of these zooms the frame is drawn one step wider, which keeps it between 2 and 3 pixels on screen. */
const FRAME_STEPS = [0.5, 0.35, 0.23, 0.15] as const;

/*
 * How far a canvas is zoomed out, for the frames on it: 0 while they keep their own width. In steps, and an attribute on
 * the world rather than a property its nodes inherit, so a zoom restyles only the bold ones, and only as it crosses a step.
 */
export function boldFrameStep(zoom: number): number {
    return FRAME_STEPS.filter((below) => zoom < below).length;
}

/*
 * What the frame of a bold node takes of the left, the right and the bottom of a page of this size. A live page is parked
 * over the canvas, where `styles.css` cannot clip it along with the rest of the node.
 */
export function boldFrameOver(width: number, height: number, zoom: number): Rect[] {
    const inset = BOLD_FRAME_INSETS_PX[boldFrameStep(zoom)]!;

    if (inset === 0) {
        return [];
    }

    return [
        { x: 0, y: 0, w: inset, h: height },
        { x: width - inset, y: 0, w: inset, h: height },
        { x: 0, y: height - inset, w: width, h: inset }
    ];
}
