import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { unrefTimeout } from '@adecore/utils/async';
import { BUILD_FILE } from '@ruimte/service/runtime';

/*
 * A daemon under the background service that finds a newer binary on disk ends itself once nothing
 * is running that would end with it, and launchd's KeepAlive (or systemd's Restart=always) starts the new one. Without it an
 * update leaves the old daemon running until someone opens the app, which may be never.
 */

type SelfUpdateVerdict =
    | 'current'
    /* No id beside the binary, as in the middle of an update that is replacing the bundle. */
    | 'unreadable'
    | 'busy'
    | 'update';

interface SelfUpdateFacts {
    running: string | null;
    onDisk: string | null;
    idle(): boolean;
}

function selfUpdateVerdict(facts: SelfUpdateFacts): SelfUpdateVerdict {
    if (facts.onDisk === null) {
        return 'unreadable';
    }
    if (facts.onDisk === facts.running) {
        return 'current';
    }
    // Only asked once the build differs, since reading the process table is the one step that costs anything.
    return facts.idle() ? 'update' : 'busy';
}

/* Where `scripts/compile.ts` writes the id, beside the binary, so the new id is read without running the new binary. */
export function buildFileOf(executable: string): string {
    return join(dirname(executable), BUILD_FILE);
}

export function readBuildFile(path: string): string | null {
    try {
        return readFileSync(path, 'utf8').trim() || null;
    } catch {
        return null;
    }
}

export interface SelfUpdateTimers {
    every(ms: number, run: () => void): () => void;
    after(ms: number, run: () => void): () => void;
}

export interface SelfUpdaterOptions {
    underService: boolean;
    running: string | null;
    readOnDisk(): string | null;
    idle(): boolean;
    /* Flushes like a SIGTERM and exits, so the service manager starts the binary that is on disk now. */
    exit(): void;
    log(line: string): void;
    timers?: SelfUpdateTimers;
}

// Reading a few bytes a minute costs nothing, and an update is rarely in a hurry.
const INTERVAL_MS = 60_000;
// A shell that just exited or a turn that just ended leaves its processes a moment to go.
const NUDGE_DELAY_MS = 3_000;

const realTimers: SelfUpdateTimers = {
    every(ms, run) {
        const timer = setInterval(run, ms);
        timer.unref?.();
        return () => clearInterval(timer);
    },
    after: unrefTimeout
};

const LOG_LINES: Record<Exclude<SelfUpdateVerdict, 'current'>, string> = {
    unreadable: 'A build id beside the binary cannot be read; waiting before updating',
    busy: 'A newer build is on disk; updating once nothing runs that would end with this one',
    update: 'A newer build is on disk and nothing would end with this one; exiting so the service starts it'
};

export class SelfUpdater {
    private readonly options: SelfUpdaterOptions;
    private readonly timers: SelfUpdateTimers;
    private stopInterval: (() => void) | null = null;
    private cancelNudge: (() => void) | null = null;
    private lastVerdict: SelfUpdateVerdict | null = null;

    constructor(options: SelfUpdaterOptions) {
        this.options = options;
        this.timers = options.timers ?? realTimers;
    }

    /* Only a daemon the service runs checks at all; any other has nobody to start it again. A checkout or the dev app has no build id to compare. */
    start(): void {
        if (!this.options.underService || this.options.running === null || this.stopInterval !== null) {
            return;
        }
        this.stopInterval = this.timers.every(INTERVAL_MS, () => this.check());
    }

    stop(): void {
        this.stopInterval?.();
        this.stopInterval = null;
        this.cancelNudge?.();
        this.cancelNudge = null;
    }

    /* Something that may have ended the last work happened: a check shortly, rather than at the next tick. */
    nudge(): void {
        if (this.stopInterval === null || this.cancelNudge !== null) {
            return;
        }
        this.cancelNudge = this.timers.after(NUDGE_DELAY_MS, () => {
            this.cancelNudge = null;
            this.check();
        });
    }

    private check(): void {
        const verdict = selfUpdateVerdict({
            running: this.options.running,
            onDisk: this.options.readOnDisk(),
            idle: this.options.idle
        });
        // Logged when it changes, so a machine that stays busy for a day writes one line and not 1440.
        if (verdict !== this.lastVerdict && verdict !== 'current') {
            this.options.log(LOG_LINES[verdict]);
        }
        this.lastVerdict = verdict;
        if (verdict === 'update') {
            this.stop();
            this.options.exit();
        }
    }
}
