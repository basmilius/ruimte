/* Counts only, so a report of a blocked loop tells an idle daemon from a busy one and names nothing. */
export interface DaemonState {
    readonly sessions: number;
    readonly chats: number;
    readonly gitWatches: number;
}

// Counting builds the list of every session and chat, too much work for every heartbeat.
const REFRESH_MS = 60_000;

/* The watchdog starts before the daemon is wired, so `startDaemon` provides the counts later. */
export class DaemonStateReader {
    private read: (() => DaemonState) | null = null;
    private last: DaemonState | null = null;
    private readAt = 0;

    provide(read: () => DaemonState): void {
        this.read = read;
        this.last = null;
    }

    /* At most a minute old; null until the daemon is wired. */
    recent(now: number): DaemonState | null {
        if (this.read !== null && (this.last === null || now - this.readAt >= REFRESH_MS)) {
            this.last = this.read();
            this.readAt = now;
        }

        return this.last;
    }
}

export const daemonState = new DaemonStateReader();
