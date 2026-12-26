import type { RTCPeerConnection, TurnProtocol } from 'werift';
import { bestEffort } from '../best-effort.ts';
import { realTimers, type Timers } from '../timers.ts';

// A relay answers within one round trip, two after a stale nonce; one that says nothing by then frees the place itself in minutes.
export const RELEASE_LIMIT_MS = 1_000;

type Allocation = Pick<TurnProtocol, 'requestWithRetry' | 'server'>;

function isAllocation(value: unknown): value is Allocation {
    return typeof value === 'object' && value !== null && 'server' in value && 'requestWithRetry' in value && typeof value.requestWithRetry === 'function';
}

/* `protocols` is private in werift, so another shape after an update reads as a connection without a relay. */
function allocationsOf(peer: RTCPeerConnection): Allocation[] {
    try {
        return peer.iceTransports
            .flatMap(({ connection }) => (connection as unknown as { protocols: { turn?: unknown }[] }).protocols)
            .map((protocol) => protocol.turn)
            .filter(isAllocation);
    } catch {
        return [];
    }
}

async function release(peer: RTCPeerConnection, allocations: readonly Allocation[]): Promise<void> {
    // First, since a client that is on the relay hears the end of the connection through it.
    await peer.sctpTransport?.stop();
    const { classes, Message, methods } = await import('werift');

    await Promise.all(
        allocations.map((allocation) => {
            const request = new Message(methods.REFRESH, classes.REQUEST).setAttribute('LIFETIME', 0);

            return bestEffort('releasing a relay', allocation.requestWithRetry(request, allocation.server));
        })
    );
}

/*
 * Closes a peer and gives its places on the relay back first, which werift leaves to their lifetime.
 * Without a relay it closes at once.
 */
export async function closePeer(peer: RTCPeerConnection, timers: Timers = realTimers): Promise<void> {
    const allocations = allocationsOf(peer);

    if (allocations.length > 0) {
        await new Promise<void>((resolve) => {
            const cancel = timers.set(resolve, RELEASE_LIMIT_MS);

            void bestEffort('releasing the relays', release(peer, allocations)).then(() => {
                cancel();
                resolve();
            });
        });
    }

    await peer.close();
}
