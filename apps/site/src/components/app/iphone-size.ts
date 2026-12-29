/*
 * An iPhone 18 Pro in points, 6.04 to a millimeter: a body of 71.9 by 150 mm around a screen of 402 by 874, whose
 * corners, buttons and island are where Xcode's simulator has them.
 */
export const SCREEN = { w: 402, h: 874, r: 62 } as const;

/* From the edge of the body to the screen. */
export const EDGE = 16;

export const IPHONE = { w: SCREEN.w + EDGE * 2, h: SCREEN.h + EDGE * 2 } as const;
