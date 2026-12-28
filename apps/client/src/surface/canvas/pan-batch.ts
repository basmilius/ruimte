export interface FrameClock {
    request(callback: () => void): number;
    cancel(handle: number): void;
}

export const windowFrames: FrameClock = {
    request: (callback) => window.requestAnimationFrame(callback),
    cancel: (handle) => window.cancelAnimationFrame(handle)
};

interface FrameBatch<T> {
    add(value: T): void;
    /* Applies what is waiting now, so what follows starts from the camera this leaves. */
    flush(): void;
}

/* A trackpad sends more wheel events than the screen draws frames, and every change of the camera re-renders
   the canvas; one change per frame, with the events of that frame merged, shows the same. */
export function createFrameBatch<T extends object>(merge: (pending: T, next: T) => T, apply: (value: T) => void, clock: FrameClock): FrameBatch<T> {
    let pending: T | null = null;
    let frame: number | null = null;

    const flush = (): void => {
        if (frame !== null) {
            clock.cancel(frame);
            frame = null;
        }

        if (pending !== null) {
            const value = pending;
            pending = null;
            apply(value);
        }
    };

    return {
        add(value) {
            pending = pending === null ? value : merge(pending, value);
            frame ??= clock.request(() => {
                frame = null;
                flush();
            });
        },
        flush
    };
}

interface PanMove {
    dx: number;
    dy: number;
}

export function createPanBatch(apply: (dx: number, dy: number) => void, clock: FrameClock): FrameBatch<PanMove> {
    return createFrameBatch<PanMove>(
        (pending, next) => ({ dx: pending.dx + next.dx, dy: pending.dy + next.dy }),
        ({ dx, dy }) => {
            if (dx !== 0 || dy !== 0) {
                apply(dx, dy);
            }
        },
        clock
    );
}
