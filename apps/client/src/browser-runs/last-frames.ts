import type { LiveStreamFrame } from '@ruimte/contracts';

// Each holds the last picture of every page of a run, so only the runs a person is likely to scroll back to.
const MAX_RUNS = 8;

/*
 * How each page last looked, by run of calls and page, so a card keeps its pictures once the browser is gone. Only this
 * window holds them, and a run that ended before it opened has none.
 */
const byRun = new Map<string, Map<string, LiveStreamFrame>>();

export function rememberFrame(run: string, page: string, frame: LiveStreamFrame): void {
    const frames = byRun.get(run) ?? new Map<string, LiveStreamFrame>();
    frames.set(page, frame);
    byRun.delete(run);
    byRun.set(run, frames);

    const oldest = byRun.keys().next().value;

    if (byRun.size > MAX_RUNS && oldest !== undefined) {
        byRun.delete(oldest);
    }
}

export function lastFrame(run: string, page: string): LiveStreamFrame | null {
    return byRun.get(run)?.get(page) ?? null;
}
