import { useEffect, useSyncExternalStore } from 'react';
import type { Endpoint } from '@/state/endpoints';
import { useLastSeen } from '@/state/last-seen';
import { pool, transport, type ConnectionState, type TransportStatus } from '@/transport';

function subscribe(onChange: () => void): () => void {
    return transport.subscribeStatus(onChange);
}
function read(): TransportStatus {
    return transport.status;
}

function readConnection(): ConnectionState {
    return transport.connection;
}

function subscribePool(onChange: () => void): () => void {
    return pool.subscribe(onChange);
}
function readPoolIds(): string[] {
    return pool.ids();
}

export function useTransportStatus(): TransportStatus {
    return useSyncExternalStore(subscribe, read);
}

export function useConnection(): ConnectionState {
    return useSyncExternalStore(subscribe, readConnection);
}

export function useEndpointConnection(endpointId: string): ConnectionState {
    return useSyncExternalStore(
        (onChange: () => void) => pool.subscribeStatus(endpointId, onChange),
        () => pool.statusOf(endpointId)
    );
}

/*
 * Keeps one machine's link up for as long as this is on screen, opening it when there is none. Only
 * for a surface that is an explicit look at that machine (its detail in settings, a section about the
 * picked machine): a list, a dot or a page about every machine
 * never holds, or opening settings would connect to all of them. Home is the one exception (`home/home-machine.ts`).
 */
export function useMachineHold(endpoint: Endpoint | null): void {
    const endpointId = endpoint?.id;

    useEffect(() => (endpoint === null ? undefined : pool.hold(endpoint)), [endpoint]);

    // By id, since a failed attempt may change the row and must not be a reason for the next one.
    useEffect(() => {
        if (endpointId !== undefined) {
            pool.retry(endpointId, 'person');
        }
    }, [endpointId]);
}

/* When a machine last had an open link on this client, or null when it never had one. */
export function useLastSeenAt(endpointId: string): number | null {
    return useLastSeen((s) => s.byEndpoint[endpointId] ?? null);
}

export function useConnectedEndpoints(): string[] {
    return useSyncExternalStore(subscribePool, readPoolIds);
}

// The same array until the set itself changes, or every render would hand React a new snapshot.
let openIds: string[] = [];

function readOpenIds(): string[] {
    const next = pool.ids().filter((endpointId) => pool.statusOf(endpointId).status === 'open');
    if (next.length !== openIds.length || next.some((id, i) => id !== openIds[i])) {
        openIds = next;
    }
    return openIds;
}

// The same object until a machine's state changes or the set does, for the same reason.
let connections: Record<string, ConnectionState> = {};

function readConnections(): Record<string, ConnectionState> {
    const ids = pool.ids();
    const same = ids.length === Object.keys(connections).length && ids.every((endpointId) => connections[endpointId] === pool.statusOf(endpointId));
    if (!same) {
        connections = Object.fromEntries(ids.map((endpointId) => [endpointId, pool.statusOf(endpointId)]));
    }
    return connections;
}

/* The state of every link the pool has, with the failure behind a closed one; a machine without a link is absent. */
export function useConnections(): Record<string, ConnectionState> {
    return useSyncExternalStore(subscribePool, readConnections);
}

export function useOpenEndpoints(): string[] {
    return useSyncExternalStore(subscribePool, readOpenIds);
}
