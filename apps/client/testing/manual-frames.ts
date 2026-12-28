import type { FrameClock } from '@/surface/canvas/pan-batch';

export interface ManualFrames {
    clock: FrameClock;
    tick(): void;
    pending(): number;
}

/* Animation frames that only run when a test draws one with `tick`. */
export function createManualFrames(): ManualFrames {
    const waiting = new Map<number, () => void>();
    let next = 1;

    return {
        clock: {
            request(callback) {
                waiting.set(next, callback);

                return next++;
            },
            cancel(handle) {
                waiting.delete(handle);
            }
        },
        tick() {
            const callbacks = [...waiting.values()];
            waiting.clear();

            for (const callback of callbacks) {
                callback();
            }
        },
        pending: () => waiting.size
    };
}
