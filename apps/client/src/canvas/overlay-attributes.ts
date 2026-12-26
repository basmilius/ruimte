/*
 * How what is drawn over a canvas finds what is around it, as the extension API documents it (`defineCanvasOverlay`):
 * `ledge` on what may be stood on, such as the dock, `wall` on what is only walked up to, such as the minimap, found
 * under the box marked `data-canvas-overlay` that `surface/CellOverlay.tsx` draws a canvas's overlay in.
 */
export const CANVAS_FLOOR_ATTRIBUTE = 'data-canvas-floor';
