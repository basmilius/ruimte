import type { Endpoint } from '@/state/endpoints';
import type { ConnectionState, Transport, TransportStatus } from '../transport-api/transport';
import { HandlerTable } from './handler-table';

/* How long a socket nobody holds stays up, so a switch there and back costs no round trip. */
const IDLE_CLOSE_MS = 30_000;

/* One object for "there is no socket", so a React store reading the pool gets a stable snapshot. */
const NO_SOCKET: ConnectionState = { status: 'closed', attempts: 0, retryAt: null, noLink: true };

/* Why a machine that is away is worth a try now: a person looks at it, or the way to it may have changed. */
export type RetryReason = 'person' | 'network';

/* What the pool needs of a socket on top of `Transport`: a way to connect it again and a way to end it. */
export interface PooledTransport extends Transport {
    /* Drops the connection and opens a new one now; what a machine switched to or from a direct connection gets. */
    reconnect(): void;
    /* Cuts short the pause before the next attempt, and leaves an open link or a running attempt alone. */
    retry(reason: RetryReason): void;
    dispose(): void;
}

interface TransportPoolOptions {
    /* Opens a socket for an endpoint. The pool builds no addresses, which is what lets a test hand it fakes. */
    open(endpoint: Endpoint): PooledTransport;
    idleMs?: number;
}

interface Entry {
    endpointId: string;
    transport: PooledTransport;
    /* How many callers need this socket up; at zero the idle countdown starts. */
    holds: number;
    idleTimer: ReturnType<typeof setTimeout> | null;
    offStatus: () => void;
}

/*
 * The sockets this client holds, one per daemon. A daemon is a socket, a socket is never shared,
 * and it never changes machines. Picking another machine picks another entry.
 */
export class TransportPool {
    private readonly open: (endpoint: Endpoint) => PooledTransport;
    private readonly idleMs: number;
    private readonly byId = new Map<string, Entry>();
    private readonly listeners = new Set<() => void>();
    private readonly statusListeners = new HandlerTable<TransportStatus>();
    private snapshot: string[] = [];

    constructor(options: TransportPoolOptions) {
        this.open = options.open;
        this.idleMs = options.idleMs ?? IDLE_CLOSE_MS;
    }

    /* The socket if there is one; null when nothing holds this endpoint and its grace period ran out. Never opens one. */
    peek(endpointId: string): Transport | null {
        return this.byId.get(endpointId)?.transport ?? null;
    }

    /*
     * Takes a hold, opening the socket when there is none. This is the only way a socket opens. It
     * stays up until every holder releases it and the idle countdown after the last one runs out.
     */
    hold(endpoint: Endpoint): () => void {
        const entry = this.entryFor(endpoint);
        entry.holds += 1;
        this.arm(entry);
        let released = false;
        return () => {
            if (released) {
                return;
            }
            released = true;
            // A hold on a socket that was dropped or replaced since has nothing left to let go of.
            if (this.byId.get(entry.endpointId) !== entry) {
                return;
            }
            entry.holds -= 1;
            this.arm(entry);
        };
    }

    /* The endpoints this client has a socket for. The array only changes when the set does. */
    ids(): string[] {
        return this.snapshot;
    }

    reconnect(endpointId: string): void {
        this.byId.get(endpointId)?.transport.reconnect();
    }

    retry(endpointId: string, reason: RetryReason): void {
        this.byId.get(endpointId)?.transport.retry(reason);
    }

    /* Closes the socket and forgets it; what a forgotten or revoked endpoint gets. */
    drop(endpointId: string): void {
        const entry = this.byId.get(endpointId);
        if (entry) {
            this.close(entry);
        }
    }

    statusOf(endpointId: string): ConnectionState {
        return this.byId.get(endpointId)?.transport.connection ?? NO_SOCKET;
    }

    /* One endpoint's status, for a row in a list of machines. */
    subscribeStatus(endpointId: string, handler: (status: TransportStatus) => void): () => void {
        return this.statusListeners.listen(endpointId, handler);
    }

    /* Any endpoint's status changed, or the pool gained or lost one. */
    subscribe(handler: () => void): () => void {
        this.listeners.add(handler);
        return () => {
            this.listeners.delete(handler);
        };
    }

    private entryFor(endpoint: Endpoint): Entry {
        const existing = this.byId.get(endpoint.id);
        if (existing) {
            return existing;
        }
        const transport = this.open(endpoint);
        const offStatus = transport.subscribeStatus(() => this.emit(endpoint.id));
        const entry: Entry = { endpointId: endpoint.id, transport, holds: 0, idleTimer: null, offStatus };
        this.byId.set(endpoint.id, entry);
        this.resnapshot();
        this.arm(entry);
        this.emit(endpoint.id);
        return entry;
    }

    /*
     * A socket nothing holds is on a countdown. It is not closed straight away because the reason
     * the last holder let go is usually a pane that closed or a switch, both of which come back.
     */
    private arm(entry: Entry): void {
        if (entry.idleTimer) {
            clearTimeout(entry.idleTimer);
            entry.idleTimer = null;
        }
        if (entry.holds > 0) {
            return;
        }
        entry.idleTimer = setTimeout(() => {
            entry.idleTimer = null;
            this.close(entry);
        }, this.idleMs);
    }

    /* By identity: the id may meanwhile name a newer socket, which is not this one to close. */
    private close(entry: Entry): void {
        if (this.byId.get(entry.endpointId) !== entry) {
            return;
        }
        this.byId.delete(entry.endpointId);
        this.retire(entry);
        this.resnapshot();
        this.emit(entry.endpointId);
    }

    /* Ends a socket that is out of the map, with nothing of it left to fire. */
    private retire(entry: Entry): void {
        if (entry.idleTimer) {
            clearTimeout(entry.idleTimer);
            entry.idleTimer = null;
        }
        entry.offStatus();
        entry.transport.dispose();
    }

    private resnapshot(): void {
        this.snapshot = [...this.byId.keys()];
    }

    private emit(endpointId: string): void {
        this.statusListeners.fanOut(endpointId, this.statusOf(endpointId).status);
        for (const handler of [...this.listeners]) {
            handler();
        }
    }
}
