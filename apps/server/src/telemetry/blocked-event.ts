import { describeActivity, type Activity } from './activity.ts';
import type { DaemonState } from './daemon-state.ts';

interface BlockedLoop {
    readonly blockedMs: number;
    readonly activity: readonly Activity[];
    readonly state: DaemonState | null;
    readonly memoryMb: number;

    /* How long before the report the process came back from a suspension; null when it had none. */
    readonly sinceWakeMs: number | null;
}

/* The scrubber drops an extra of `blockedEvent` that is neither here nor in `DEFAULT_EXTRAS`. */
export const BLOCKED_EXTRAS: readonly string[] = ['activity', 'sessions', 'chats', 'git_watches', 'memory_mb', 'since_wake_s'];

export function blockedEvent({ blockedMs, activity, state, memoryMb, sinceWakeMs }: BlockedLoop, now: number) {
    return {
        message: 'The event loop is blocked',
        level: 'error' as const,
        fingerprint: ['event-loop-blocked'],
        tags: { hang: 'event-loop' },
        extra: {
            blocked_ms: blockedMs,
            activity: describeActivity(activity, now),
            memory_mb: memoryMb,
            ...(state === null ? {} : { sessions: state.sessions, chats: state.chats, git_watches: state.gitWatches }),
            ...(sinceWakeMs === null ? {} : { since_wake_s: Math.round(sinceWakeMs / 1000) })
        }
    };
}
