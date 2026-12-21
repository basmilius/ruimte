import type { OpenedSource, SourceEndReason, SourcePointer } from '@/capture/types';
import { stopStream } from './stream';

/* How long a target may be away before its recording ends, so a grid that draws a cell again in the next frame ends nothing. */
export const GONE_GRACE_MS = 250;

export interface Timers {
    set(run: () => void, ms: number): unknown;
    clear(timer: unknown): void;
}

export const liveTimers: Timers = {
    set: (run, ms) => setTimeout(run, ms),
    clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>)
};

export type TargetState = 'present' | SourceEndReason;

/* How long a start waits for the window to draw; a window macOS does not draw runs no frame at all. */
export const DRAWN_DEADLINE_MS = 1500;

/* Waits for a promise, or for `ms`, whichever comes first. */
export function atMost(wait: Promise<void>, ms: number, timers: Timers): Promise<void> {
    return new Promise((resolve) => {
        const timer = timers.set(resolve, ms);

        void wait.finally(() => {
            timers.clear(timer);
            resolve();
        });
    });
}

/*
 * Watches what a source shows and calls `onEnd` once it stayed away for `GONE_GRACE_MS`. Answers how
 * to stop watching.
 */
export function watchTarget(
    read: () => TargetState,
    subscriptions: Array<(listener: () => void) => () => void>,
    onEnd: (reason: SourceEndReason) => void,
    timers: Timers
): () => void {
    let timer: unknown = null;
    let ended = false;

    const check = (): void => {
        if (ended) {
            return;
        }

        if (read() === 'present') {
            if (timer !== null) {
                timers.clear(timer);
                timer = null;
            }

            return;
        }

        timer ??= timers.set(() => {
            timer = null;
            const state = read();

            if (state !== 'present' && !ended) {
                ended = true;
                onEnd(state);
            }
        }, GONE_GRACE_MS);
    };

    const offs = subscriptions.map((subscribe) => subscribe(check));
    check();

    return () => {
        ended = true;

        if (timer !== null) {
            timers.clear(timer);
        }

        for (const off of offs) {
            off();
        }
    };
}

export interface Assembly {
    stream: MediaStream;
    cssWidth: number;
    cssHeight: number;
    pointerInFrames: boolean;
    onPointer?(listener: (pointer: SourcePointer) => void): () => void;

    /* Lets go of everything the source held besides its tracks: the shell's grant, the pages held live. */
    release(): void;

    /* Starts watching the target; called with how to end the source. */
    watch?(end: (reason: SourceEndReason) => void): () => void;
}

/*
 * Makes an opened source of a stream. When the target goes away its listeners hear why and then its
 * tracks end, which is what finishes the recorder's reading; a track Chromium ends itself counts as gone.
 */
export function assemble(parts: Assembly): OpenedSource {
    const endListeners = new Set<(reason: SourceEndReason) => void>();
    let closed = false;
    let ended = false;

    const end = (reason: SourceEndReason): void => {
        if (ended || closed) {
            return;
        }

        ended = true;

        for (const listener of [...endListeners]) {
            listener(reason);
        }

        stopStream(parts.stream);
    };

    const tracks = parts.stream.getVideoTracks();
    const onTrackEnded = (): void => end('gone');

    for (const track of tracks) {
        track.addEventListener('ended', onTrackEnded);
    }

    const unwatch = parts.watch?.(end) ?? null;

    return {
        stream: parts.stream,
        cssWidth: parts.cssWidth,
        cssHeight: parts.cssHeight,
        pointerInFrames: parts.pointerInFrames,
        ...(parts.onPointer === undefined ? {} : { onPointer: parts.onPointer }),
        onEnded(listener) {
            endListeners.add(listener);

            return () => {
                endListeners.delete(listener);
            };
        },
        close() {
            if (closed) {
                return;
            }

            closed = true;
            unwatch?.();

            for (const track of tracks) {
                track.removeEventListener('ended', onTrackEnded);
            }

            stopStream(parts.stream);
            parts.release();
        }
    };
}
