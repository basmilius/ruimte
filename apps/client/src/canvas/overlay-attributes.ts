/*
 * How what is drawn over a canvas finds what is around it, as the extension API documents it (`defineCanvasOverlay`):
 * `ledge` on what may be stood on, such as the dock, `wall` on what is only walked up to, such as the minimap, found
 * under the box marked `data-canvas-overlay` that `surface/CellOverlay.tsx` draws a canvas's overlay in.
 */
export const CANVAS_FLOOR_ATTRIBUTE = 'data-canvas-floor';

/* On the dock, whose bar wraps to more rows in a narrow cell, so what stands above it follows its height. */
export const DOCK_ANCHOR_CLASS = '[anchor-name:--canvas-dock]';

/* Just above that dock. What wears it stands after the dock in the same overlay box, and at the height of one row without a dock. */
export const ABOVE_DOCK_CLASS = 'bottom-[calc(anchor(--canvas-dock_top,--spacing(14.5))+--spacing(1.5))]';
