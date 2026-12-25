import { systemClock, type Clock } from '@adecore/agents/coordination';
import { cancellableTimeout } from '@adecore/utils/async';

/* A timer a test can replace, with the callback first. */
export interface Timers {
    set(run: () => void, ms: number): () => void;
}

export const realTimers: Timers = {
    set: (run, ms) => cancellableTimeout(ms, run)
};

// A busy event loop runs a timer a little late; one this much later means the machine slept.
export const SLEPT_AFTER_MS = 5_000;

/*
 * A limit on work this machine does itself, answering how to call it off. Work that slept along with the machine did not
 * have the time the clock says, so a limit that comes due far too late starts over, as often as the machine sleeps.
 */
export function limitAwake(ms: number, run: () => void, now: () => number = Date.now): () => void {
    let timer: ReturnType<typeof setTimeout>;

    const arm = (): void => {
        const armedAt = now();

        timer = setTimeout(() => {
            if (now() - armedAt > ms + SLEPT_AFTER_MS) {
                arm();
            } else {
                run();
            }
        }, ms);
    };

    arm();

    return () => clearTimeout(timer);
}

/* The answer of this work, or the error `late` makes once it takes longer than `ms`. The work itself goes on. */
export function withinLimit<T>(work: Promise<T>, ms: number, late: () => Error): Promise<T> {
    return new Promise((answer, refuse) => {
        const stopTimer = limitAwake(ms, () => refuse(late()));

        work.then(answer, refuse).finally(stopTimer);
    });
}

/* A timer asleep with the machine runs late by as long as it slept, so the wall clock is read again at least this often. */
export const MAX_WAIT_MS = 60_000;

/*
 * The outbox's clock with no wait longer than a minute: a routine due while the lid was closed runs
 * within a minute of waking instead of the length of the sleep later. A wait that ends early only
 * makes the worker look again and find nothing due yet.
 */
export function wakefulClock(clock: Clock = systemClock): Clock {
    return {
        now: () => clock.now(),
        setTimeout: (run, ms) => clock.setTimeout(run, Math.min(ms, MAX_WAIT_MS)),
        clearTimeout: (handle) => clock.clearTimeout(handle)
    };
}
