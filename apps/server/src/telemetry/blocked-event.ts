import { describeActivity, type Activity } from './activity.ts';
import type { DaemonState } from './daemon-state.ts';
import { HEARTBEAT_MS } from './loop-watch.ts';
import type { OpenWork } from './work-board.ts';

interface BlockedLoop {
    readonly blockedMs: number;
    readonly activity: readonly Activity[];

    /* What the main thread had not finished, newest first. */
    readonly open: readonly OpenWork[];

    /* Whether the computer came out of sleep as the silence began. */
    readonly woke: boolean;

    /* The processor time of the whole process since the last heartbeat. */
    readonly cpuMs: number;
    readonly state: DaemonState | null;
    readonly memoryMb: number;

    /* How long before the report the process came back from a suspension; null when it had none. */
    readonly sinceWakeMs: number | null;
}

/* The scrubber drops an extra of `blockedEvent` that is neither here nor in `DEFAULT_EXTRAS`. */
export const BLOCKED_EXTRAS: readonly string[] = ['cause', 'open_work', 'cpu_ms', 'activity', 'sessions', 'chats', 'git_watches', 'memory_mb', 'since_wake_s'];

const OPEN_WORK_LIMIT = 10;

/*
 * What a block comes from, as far as the daemon can tell. Work whose own code held the thread for most of the silence
 * is the cause; one that began late may only follow what blocked. After a wait the thread may have been in any open
 * work, so only what began within the silence is named, as a guess.
 */
export function blockCause(open: readonly OpenWork[], blockedMs: number, woke: boolean, now: number): string {
    const holder = open.find((work) => work.holdsThread && now - work.at >= blockedMs / 2);

    if (holder !== undefined) {
        return describeWork(holder, now);
    }

    if (woke) {
        return 'the computer slept or paused the process';
    }

    const newest = open.find((work) => now - work.at <= blockedMs + HEARTBEAT_MS);

    return newest === undefined ? 'unknown' : `probably ${describeWork(newest, now)}`;
}

function describeWork(work: OpenWork, now: number): string {
    return `${work.label} for ${((now - work.at) / 1000).toFixed(1)} s`;
}

export function blockedEvent({ blockedMs, activity, open, woke, cpuMs, state, memoryMb, sinceWakeMs }: BlockedLoop, now: number) {
    return {
        message: 'The event loop is blocked',
        level: 'error' as const,
        fingerprint: ['event-loop-blocked'],
        tags: { hang: 'event-loop' },
        extra: {
            blocked_ms: blockedMs,
            cause: blockCause(open, blockedMs, woke, now),
            open_work: open.slice(0, OPEN_WORK_LIMIT).map((work) => describeWork(work, now)),
            cpu_ms: cpuMs,
            activity: describeActivity(activity, now),
            memory_mb: memoryMb,
            ...(state === null ? {} : { sessions: state.sessions, chats: state.chats, git_watches: state.gitWatches }),
            ...(sinceWakeMs === null ? {} : { since_wake_s: Math.round(sinceWakeMs / 1000) })
        }
    };
}
