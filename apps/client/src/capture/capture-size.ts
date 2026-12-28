import type { CaptureScaleChoice } from '@/state/settings';

/*
 * The size of a recording, fixed when it starts. H.264 in an MP4 cannot change size halfway, needs even
 * sides, and level 5.2 carries at most 3840 by 2160, so a source larger than that is scaled down evenly
 * and an odd side gets one pixel of padding instead of a resample that would soften every pixel.
 */

export const CAPTURE_MAX_LONG_SIDE = 3840;
export const CAPTURE_MAX_AREA = 3840 * 2160;

export interface CaptureSize {
    /* The encoded frame, both sides even. */
    width: number;

    height: number;

    /* Where the source is drawn in that frame, from the top left; the rest is padding. */
    contentWidth: number;

    contentHeight: number;
}

/* Pixels per CSS pixel at a scale, given the device pixel ratio of the window. */
export function pixelsPerCssPixel(scale: CaptureScaleChoice, devicePixelRatio: number): number {
    return scale === 'screen' ? devicePixelRatio : 1;
}

/* `cssWidth` and `cssHeight` are the source as laid out, before any canvas zoom; `scale` is what `pixelsPerCssPixel` gives. */
export function captureFrameSize(cssWidth: number, cssHeight: number, scale: number): CaptureSize {
    let contentWidth = Math.max(1, Math.round(cssWidth * scale));
    let contentHeight = Math.max(1, Math.round(cssHeight * scale));
    const factor = Math.min(1, CAPTURE_MAX_LONG_SIDE / Math.max(contentWidth, contentHeight), Math.sqrt(CAPTURE_MAX_AREA / (contentWidth * contentHeight)));

    if (factor < 1) {
        contentWidth = Math.max(1, Math.floor(contentWidth * factor));
        contentHeight = Math.max(1, Math.floor(contentHeight * factor));
    }

    return {
        width: contentWidth + (contentWidth % 2),
        height: contentHeight + (contentHeight % 2),
        contentWidth,
        contentHeight
    };
}
