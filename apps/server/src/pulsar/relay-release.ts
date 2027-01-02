import type { RTCPeerConnection, TurnProtocol } from 'werift';
import { bestEffort } from '../best-effort.ts';
import { realTimers, type Timers } from '../timers.ts';

// A relay answers within one round trip, two after a stale nonce; one that says nothing by then frees the place itself in minutes.
export const RELEASE_LIMIT_MS = 1_000;

type Allocation = Pick<TurnProtocol, 'requestWithRetry' | 'server'>;

interface Socket {
    readonly turn?: unknown;
    close?(): Promise<void>;
}

interface SocketOwner {
    protocols: Socket[];
    readonly nominated?: { readonly protocol: unknown };
}

function isAllocation(value: unknown): value is Allocation {
    return typeof value === 'object' && value !== null && 'server' in value && 'requestWithRetry' in value && typeof value.requestWithRetry === 'function';
}

/* `protocols` is private in werift, so another shape after an update reads as a connection without a relay. */
function socketOwners(peer: RTCPeerConnection): SocketOwner[] {
    return (peer.iceTransports ?? []).map(({ connection }) => connection as unknown as SocketOwner).filter((owner) => Array.isArray(owner?.protocols));
}

function allocationsOf(peer: RTCPeerConnection): Allocation[] {
    return socketOwners(peer)
        .flatMap(({ protocols }) => protocols)
        .map(({ turn }) => turn)
        .filter(isAllocation);
}

async function release(allocations: readonly Allocation[]): Promise<void> {
    const { classes, Message, methods } = await import('werift');

    await Promise.all(
        allocations.map((allocation) => {
            const request = new Message(methods.REFRESH, classes.REQUEST).setAttribute('LIFETIME', 0);

            return bestEffort('releasing a relay', allocation.requestWithRetry(request, allocation.server));
        })
    );
}

/* Waits for the release no longer than the limit; what comes of it changes nothing for the connection. */
function withinReleaseLimit(releasing: Promise<void>, timers: Timers): Promise<void> {
    return new Promise((resolve) => {
        const cancel = timers.set(resolve, RELEASE_LIMIT_MS);

        void bestEffort('releasing the relays', releasing).then(() => {
            cancel();
            resolve();
        });
    });
}

/*
 * Closes a peer and gives its places on the relay back first, which werift leaves to their lifetime.
 * Without a relay it closes at once.
 */
export async function closePeer(peer: RTCPeerConnection, timers: Timers = realTimers): Promise<void> {
    const allocations = allocationsOf(peer);

    if (allocations.length > 0) {
        const goodbye = async (): Promise<void> => {
            // First, since a client that is on the relay hears the end of the connection through it.
            await peer.sctpTransport?.stop();
            await release(allocations);
        };

        await withinReleaseLimit(goodbye(), timers);
    }

    await peer.close();
}

/* Gives back the places on the relay an open connection does not send over, and answers how many those were. */
export async function releaseRelays(peer: RTCPeerConnection, timers: Timers = realTimers): Promise<number> {
    const unused: Array<{ socket: Socket; allocation: Allocation }> = [];

    for (const owner of socketOwners(peer)) {
        owner.protocols = owner.protocols.filter((socket) => {
            if (socket === owner.nominated?.protocol || !isAllocation(socket.turn)) {
                return true;
            }

            unused.push({ socket, allocation: socket.turn });

            return false;
        });
    }

    if (unused.length > 0) {
        await withinReleaseLimit(release(unused.map(({ allocation }) => allocation)), timers);
        await Promise.all(unused.map(({ socket }) => bestEffort('closing a relay', socket.close?.())));
    }

    return unused.length;
}
