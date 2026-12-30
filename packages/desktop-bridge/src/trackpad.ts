/* `alignment` for something that falls into line with something else, `level` for a step or a limit that is reached. */
export type HapticPattern = 'alignment' | 'level';

/* The trackpad of this Mac, beyond what a page hears of it as a wheel. */
export interface TrackpadBridge {
    /* Plays only while a finger rests on a trackpad that can, and never when the person turned it off in macOS. */
    haptic(pattern: HapticPattern): void;
    /* A double-tap with two fingers over this window, in the page's coordinates. */
    onSmartZoom(listener: (at: { x: number; y: number }) => void): () => void;
    /* The press that is down over this window became a force click, in the page's coordinates. Once per press, and
       its click still follows. macOS plays the haptic. */
    onForceClick?(listener: (at: { x: number; y: number }) => void): () => void;
}
