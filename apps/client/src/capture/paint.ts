/*
 * The colors drawn into a recording itself. A video leaves Ruimte and no theme reaches it, so these are
 * paint, not tokens: a system pointer's black and white, and black around a source that does not fill
 * the frame, which a player shows as its own letterbox.
 */
export const POINTER_FILL = '#000000';
export const POINTER_OUTLINE = '#ffffff';
// A press shows as a soft disc under the tip, so a click reads in the clip.
export const POINTER_PRESSED = 'rgba(0, 0, 0, 0.2)';
export const FRAME_BORDER = '#000000';
