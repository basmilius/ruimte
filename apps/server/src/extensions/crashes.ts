import type { Clock } from '@adecore/agents/coordination';

export const MAX_CRASHES = 3;
const CRASH_WINDOW_MS = 10 * 60_000;
// After this long on its feet a crash stands on its own, so three over weeks never turn an extension off.
const RAN_WELL_MS = 5 * 60_000;
// Before the start after the first crash and the one after the second. The third is the last.
const RESTART_WAITS_MS = [1_000, 10_000] as const;

/*
 * The crashes of each extension's process, and the start that waits after one. Three within ten minutes keep it down until
 * `forget`. An answered call says nothing here: a process that answers and dies a moment later is still one that crashes.
 */
export class ExtensionCrashes {
    private readonly times = new Map<string, number[]>();
    private readonly restarts = new Map<string, unknown>();
    private readonly clock: Clock;

    constructor(clock: Clock) {
        this.clock = clock;
    }

    isDown(id: string): boolean {
        return (this.times.get(id)?.length ?? 0) >= MAX_CRASHES;
    }

    /* A process that started at `startedAt` ended by itself. `restart` runs after a wait, unless this one keeps it down. */
    add(id: string, startedAt: number, restart?: () => void): void {
        const now = this.clock.now();
        const earlier = now - startedAt >= RAN_WELL_MS ? [] : (this.times.get(id) ?? []).filter((time) => now - time < CRASH_WINDOW_MS);
        const wait = RESTART_WAITS_MS[earlier.length];

        this.times.set(id, [...earlier, now]);
        this.cancelRestart(id);

        if (restart === undefined || wait === undefined) {
            return;
        }

        this.restarts.set(
            id,
            this.clock.setTimeout(() => {
                this.restarts.delete(id);
                restart();
            }, wait)
        );
    }

    forget(id: string): void {
        this.times.delete(id);
        this.cancelRestart(id);
    }

    cancelRestart(id: string): void {
        this.clock.clearTimeout(this.restarts.get(id));
        this.restarts.delete(id);
    }

    cancelRestarts(): void {
        for (const id of [...this.restarts.keys()]) {
            this.cancelRestart(id);
        }
    }
}
