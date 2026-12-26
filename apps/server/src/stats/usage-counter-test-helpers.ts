import type { Launcher } from '../telemetry/reporter.ts';
import { UsageCounter } from './usage-counter.ts';

/* A counter on the test's own clock, which keeps its days in memory and never writes. */
export function usageCounterAt(now: () => number, launcher: Launcher = 'desktop'): UsageCounter {
    return new UsageCounter({
        store: { read: async () => null, write: async () => undefined },
        describe: () => ({ version: '1.2.3', launcher }),
        now,
        schedule: () => () => undefined
    });
}
