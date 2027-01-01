import type { Activity } from './activity.ts';
import { blockCause, blockedEvent } from './blocked-event.ts';
import type { DaemonState } from './daemon-state.ts';
import { StallLog } from './loop-lag.ts';
import { HEARTBEAT_MS, LoopWatch, STARTING_THRESHOLD_MS } from './loop-watch.ts';
import { daemonBeforeSend, daemonClientOptions, nodeContext, type TelemetrySettings } from './reporter.ts';
import { WorkBoard } from './work-board.ts';

declare const self: Worker;

/* The first message sets the worker up; every later one is a heartbeat of the main thread. */
export interface WatchdogStart {
    readonly telemetry: TelemetrySettings | null;

    /* The memory of the main thread's `WorkBoard`, which can be read while that thread is stuck. */
    readonly work: SharedArrayBuffer;
}

export interface WatchdogBeat {
    readonly activity: readonly Activity[];
    readonly state: DaemonState | null;

    /* The worst lag of the main thread's sample timer since the previous heartbeat. */
    readonly lagMs: number;
}

/* The lag of a heartbeat, sent back once the worker knows the process did not sleep in it. */
export interface WatchdogLag {
    readonly lagMs: number;
}

type Sentry = typeof import('@sentry/bun');

let watch: LoopWatch | null = null;
let startWatch: LoopWatch | null = null;
let stalls: StallLog | null = null;
let sentry: Sentry | null = null;
let activity: readonly Activity[] = [];
let state: DaemonState | null = null;
let lastBeatAt = 0;
let work: WorkBoard | null = null;
let cpuAtBeat = process.cpuUsage();

self.onmessage = (event: MessageEvent<WatchdogStart | WatchdogBeat>) => {
    const now = Date.now();
    if (watch !== null && stalls !== null) {
        if (!('activity' in event.data)) {
            return;
        }

        activity = event.data.activity;
        state = event.data.state;

        cpuAtBeat = process.cpuUsage();

        const verdict = watch.beat(now);
        startWatch?.beat(now);
        if (verdict?.state === 'recovered') {
            log(`The event loop answers again after ${seconds(verdict.blockedMs)} s`);
        }

        const paused = watch.pausedSince(lastBeatAt);
        const stall = stalls.beat(now, event.data.lagMs, paused, lastActivitySince(lastBeatAt));
        lastBeatAt = now;

        if (stall !== null) {
            log(stall);
        }

        if (!paused) {
            self.postMessage({ lagMs: event.data.lagMs } satisfies WatchdogLag);
        }

        return;
    }
    watch = new LoopWatch(now);
    startWatch = new LoopWatch(now, STARTING_THRESHOLD_MS);
    stalls = new StallLog(now);
    lastBeatAt = now;

    if ('telemetry' in event.data) {
        work = new WorkBoard(event.data.work);

        if (event.data.telemetry !== null) {
            void startReporting(event.data.telemetry);
        }
    }

    setInterval(check, HEARTBEAT_MS);
};

function lastActivitySince(at: number): string | null {
    const newest = activity.at(-1);
    return newest !== undefined && newest.at >= at ? newest.label : null;
}

function check(): void {
    const summary = stalls?.check(Date.now()) ?? null;
    if (summary !== null) {
        log(summary);
    }

    const now = Date.now();
    const verdict = watch?.check(now);
    const startVerdict = startWatch?.check(now);

    const open = verdict?.state === 'blocked' || startVerdict?.state === 'blocked' ? (work?.open() ?? []) : [];
    const woke = watch?.justWoke() ?? false;

    if (verdict?.state === 'blocked') {
        // The main thread's console is stuck with it, and its log lines carry no time of their own here.
        log(`The event loop has not answered for ${seconds(verdict.sinceMs)} s, cause: ${blockCause(open, verdict.sinceMs, woke, now)}`);
    }

    // The daemon hands over its state once it is wired.
    const reported = state === null ? startVerdict : verdict;

    if (reported?.state !== 'blocked') {
        return;
    }

    sentry?.captureEvent(
        blockedEvent(
            {
                blockedMs: reported.sinceMs,
                activity,
                open,
                woke,
                cpuMs: cpuSinceBeat(),
                state,
                // Of the whole process, so the worker reads it while the main thread cannot.
                memoryMb: Math.round(process.memoryUsage().rss / 1_048_576),
                sinceWakeMs: watch?.sinceWake(now) ?? null
            },
            now
        )
    );
}

/* What the whole process computed since the last heartbeat: next to nothing says the main thread waits, on a disk or a computer that sleeps. */
function cpuSinceBeat(): number {
    const { user, system } = process.cpuUsage(cpuAtBeat);

    return Math.round((user + system) / 1000);
}

/* Its own client: the main thread cannot send while it is the one that hangs. Without a stack, which Bun cannot take of another thread. */
async function startReporting(settings: TelemetrySettings): Promise<void> {
    const loaded = await import('@sentry/bun');
    loaded.initWithoutDefaultIntegrations(daemonClientOptions(loaded, settings, daemonBeforeSend(settings), [nodeContext(loaded)]));
    sentry = loaded;
}

function log(line: string): void {
    console.error(`${new Date().toISOString()} ${line}`);
}

function seconds(ms: number): string {
    return (ms / 1000).toFixed(1);
}
