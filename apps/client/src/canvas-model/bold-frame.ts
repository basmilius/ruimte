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

/* Of the canvas between that frame and the selection ring, or a blue ring would drown in a blue frame. */
export const BOLD_RING_GAP_PX = 2;

/* Below each of these zooms the frame is drawn one step wider, which keeps it between 2 and 3 pixels on screen. */
const FRAME_STEPS = [0.5, 0.35, 0.23, 0.15] as const;

/*
 * How far a canvas is zoomed out, for the frames on it: 0 while they keep their own width. In steps, and an attribute on
 * the world rather than a property its nodes inherit, so a zoom restyles only the bold ones, and only as it crosses a step.
 */
export function boldFrameStep(zoom: number): number {
    return FRAME_STEPS.filter((below) => zoom < below).length;
}
