import type { ConnectionState } from '../transport-api/transport';

export interface WakePool {
    ids(): string[];
    statusOf(endpointId: string): ConnectionState;
    reconnect(endpointId: string): void;
}

/*
 * Tries every closed machine again right away, also one waiting out a backoff. One that is already
 * trying keeps its attempt, and one that is open is left alone; a link that died quietly is noticed by
 * its own liveness check.
 */
function reconnectStale(pool: WakePool): void {
    for (const endpointId of pool.ids().filter((id) => pool.statusOf(id).status === 'closed')) {
        pool.reconnect(endpointId);
    }
}

/*
 * Safari on iOS and iPadOS stops a page's timers and sockets while it is in the background or the
 * screen is locked. A backoff that was counting when that happened can still have half a minute to
 * go when the person comes back, so a page that turns visible tries again at once.
 */
export function startWakeReconnect(pool: WakePool, doc: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'> = document): () => void {
    const onChange = (): void => {
        if (doc.visibilityState === 'visible') {
            reconnectStale(pool);
        }
    };
    doc.addEventListener('visibilitychange', onChange);
    return () => doc.removeEventListener('visibilitychange', onChange);
}
