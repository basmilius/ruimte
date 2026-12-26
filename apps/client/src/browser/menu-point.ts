interface HostRect {
    left: number;
    top: number;
}

/*
 * Electron reports a webview context menu in embedder-window coordinates. Guest actions need that
 * point translated from the scaled host back into the guest's unscaled CSS pixels.
 */
export function menuPointFor(params: { x: number; y: number }, hostRect: HostRect, zoom: number): { x: number; y: number } {
    const scale = zoom > 0 ? zoom : 1;

    return {
        x: Math.round((params.x - hostRect.left) / scale),
        y: Math.round((params.y - hostRect.top) / scale)
    };
}
