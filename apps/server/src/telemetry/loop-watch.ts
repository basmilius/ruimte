export const HANG_THRESHOLD_MS = 5000;

/* From when a block of a daemon that still starts is reported: a slow disk or a virus scanner holds up its first reads, and the app waits this long for it. */
export const STARTING_THRESHOLD_MS = 20_000;
export const HEARTBEAT_MS = 1000;

/* A computer that wakes is busy with everything that slept, so the first moments after it say nothing of the daemon. */
const JUST_WOKE_MS = 10_000;

type LoopVerdict = { state: 'blocked'; sinceMs: number } | { state: 'recovered'; blockedMs: number } | null;

/*
 * Tells from the heartbeats of the main thread whether its event loop is stuck. Runs in the watchdog
 * worker, which keeps ticking while the main thread does not; a block is reported once, and its end once.
 */
export class LoopWatch {
    private lastBeat: number;
    private lastCheck: number;
    private blocked = false;
    private lastPauseEnd = Number.NEGATIVE_INFINITY;
    private readonly thresholdMs: number;

    constructor(now: number, thresholdMs = HANG_THRESHOLD_MS) {
        this.lastBeat = now;
        this.lastCheck = now;
        this.thresholdMs = thresholdMs;
    }

    beat(now: number): LoopVerdict {
        // After a sleep the first heartbeat can come before the worker's own check does.
        if (this.wasSuspended(now)) {
            this.lastPauseEnd = now;
        }

        const silentMs = now - this.lastBeat;
        this.lastBeat = now;
        if (!this.blocked) {
            return null;
        }
        this.blocked = false;
        return { state: 'recovered', blockedMs: silentMs };
    }

    check(now: number): LoopVerdict {
        const suspended = this.wasSuspended(now);
        this.lastCheck = now;
        // The machine slept, or the whole process was stopped: the main thread missed nothing the worker saw.
        if (suspended) {
            this.lastBeat = now;
            this.lastPauseEnd = now;
            return null;
        }
        const silentMs = now - this.lastBeat;
        if (this.blocked || silentMs < this.thresholdMs) {
            return null;
        }
        this.blocked = true;
        return { state: 'blocked', sinceMs: silentMs };
    }

    /* Whether the worker was suspended at some point after `at`, so a lag the main thread measured since then is no stall. */
    pausedSince(at: number): boolean {
        return this.lastPauseEnd >= at;
    }

    /* Whether this silence began with a wake from sleep, or the first moments after one. */
    justWoke(): boolean {
        return this.lastPauseEnd >= this.lastBeat - JUST_WOKE_MS;
    }

    /* How long ago the process came back from its last suspension; null when it had none. */
    sinceWake(now: number): number | null {
        return Number.isFinite(this.lastPauseEnd) ? now - this.lastPauseEnd : null;
    }

    /* The worker checks every `HEARTBEAT_MS`, so a check that comes far later says the worker was suspended too. */
    private wasSuspended(now: number): boolean {
        return now - this.lastCheck > 2 * HEARTBEAT_MS;
    }
}
