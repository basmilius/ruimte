/* Attaching a webview takes a few milliseconds of the frame, and on a full canvas the layers of that frame cost ten times
   as much, however many attach in it. A few at a time keep a zoom moving and do not pay for a frame per page. */
const STARTS_PER_FRAME = 4;

export function createPreviewStarts(nextFrame: (frame: () => void) => void, perFrame = STARTS_PER_FRAME) {
    const waiting = new Set<() => void>();
    let busy = false;

    const run = (): void => {
        const next = [...waiting].slice(0, perFrame);

        if (next.length === 0) {
            busy = false;
            return;
        }

        busy = true;
        nextFrame(run);

        for (const start of next) {
            waiting.delete(start);
            start();
        }
    };

    return (start: () => void): (() => void) => {
        waiting.add(start);

        if (!busy) {
            run();
        }

        return () => {
            waiting.delete(start);
        };
    };
}

export const startCanvasPreview = createPreviewStarts((frame) => window.requestAnimationFrame(frame));
