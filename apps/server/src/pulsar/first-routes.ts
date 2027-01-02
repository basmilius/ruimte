import { wait } from '@adecore/utils/async';
import type { RTCPeerConnection } from 'werift';

/*
 * How long an offer or an answer waits for routes before it leaves; what is found later follows on its own. Signals
 * that go to the other machine itself mean its own addresses are most likely all a route needs, and those are there at once.
 */
export const BROKER_GATHER_MS = 100;
export const NEAR_GATHER_MS = 30;

/*
 * werift waits for every gather it starts inside setLocalDescription, TURN retries included. Started here first, it
 * can check the routes in the description while the rest keep gathering.
 */
export async function gatherFirstRoutes(peer: RTCPeerConnection, waitMs: number): Promise<void> {
    const gathering = Promise.allSettled(peer.iceTransports.map((transport) => transport.gather()));
    const timer = new AbortController();
    await Promise.race([gathering, wait(waitMs, timer.signal)]);
    timer.abort();
}
