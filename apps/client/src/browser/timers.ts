export interface Timers {
    set(run: () => void, ms: number): unknown;
    clear(timer: unknown): void;
}

export const liveTimers: Timers = {
    set: (run, ms) => setTimeout(run, ms),
    clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>)
};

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
