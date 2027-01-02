import { expect, test } from 'bun:test';
import { RTCPeerConnection, StunOverTurnProtocol, TurnProtocol, type Address, type Transport } from 'werift';
import type { Timers } from '../timers.ts';
import { FAKE_TURN_LOGIN, FakeTurn } from './fake-turn-test-helpers.ts';
import { closePeer, RELEASE_LIMIT_MS } from './relay-release.ts';

const SERVER: Address = ['192.0.2.1', 3478];
const CLIENT: Address = ['192.0.2.2', 50_000];

/* A real werift peer with a real TURN client on it, whose packets go to the fake server by a call. */
async function relayedPeer() {
    const turn = new FakeTurn(['192.0.2.1', 49_152]);
    const transport: Transport = {
        type: 'udp',
        address: { address: CLIENT[0], port: CLIENT[1], family: 'IPv4' },
        closed: false,
        onData: () => undefined,
        send: async (data) => {
            const reply = turn.answer(data, CLIENT);

            if (reply !== null) {
                queueMicrotask(() => transport.onData(reply, SERVER));
            }
        },
        close: async () => {
            transport.closed = true;
        }
    };
    const client = new TurnProtocol(SERVER, FAKE_TURN_LOGIN.username, FAKE_TURN_LOGIN.credential, 600, transport);
    await client.connectionMade();

    const peer = new RTCPeerConnection({ iceServers: [], iceUseDefaultStunServer: false });
    peer.createDataChannel('test');
    // The private list `closePeer` reads; a werift that keeps it elsewhere fails here.
    const { protocols } = peer.iceTransports[0]!.connection as unknown as { protocols: unknown[] };
    expect(protocols).toBeArray();
    protocols.push(new StunOverTurnProtocol(client));

    return { peer, turn, transport };
}

/* Timers that run only when the test says so. */
function heldTimers() {
    const held = { waits: [] as number[], cancelled: 0, expire: (): void => undefined };
    const timers: Timers = {
        set: (run, ms) => {
            held.waits.push(ms);
            held.expire = run;

            return () => {
                held.cancelled += 1;
            };
        }
    };

    return { held, timers };
}

test('a peer that closes gives its place on the relay back before its socket goes', async () => {
    const { peer, turn, transport } = await relayedPeer();
    const { held, timers } = heldTimers();
    await closePeer(peer, timers);

    expect(turn.granted).toEqual(['allocate', 'refresh 0']);
    expect(transport.closed).toBe(true);
    expect(held).toMatchObject({ waits: [RELEASE_LIMIT_MS], cancelled: 1 });
});

test('a stale nonce is answered with the fresh one, so the place still comes back', async () => {
    const { peer, turn } = await relayedPeer();
    turn.renewNonce();
    await closePeer(peer, heldTimers().timers);

    expect(turn.refreshes).toBe(2);
    expect(turn.granted).toEqual(['allocate', 'refresh 0']);
});

test('a relay that says nothing holds the close no longer than the limit', async () => {
    const { peer, turn, transport } = await relayedPeer();
    const { held, timers } = heldTimers();
    turn.silent = true;
    const closing = closePeer(peer, timers);
    await new Promise((resolve) => setImmediate(resolve));
    expect(transport.closed).toBe(false);

    held.expire();
    await closing;
    expect(transport.closed).toBe(true);
    expect(peer.connectionState).toBe('closed');
});

test('a peer without a relay, or of a shape this does not know, closes at once', () => {
    const { held, timers } = heldTimers();
    const shapes = [
        {},
        { iceTransports: [{ connection: {} }] },
        { iceTransports: [{ connection: { protocols: [{ type: 'stun' }, { turn: { server: SERVER } }] } }] }
    ];

    for (const shape of shapes) {
        let closed = false;
        const peer = {
            ...shape,
            close: async () => {
                closed = true;
            }
        };
        void closePeer(peer as unknown as RTCPeerConnection, timers);
        expect(closed).toBe(true);
    }

    expect(held.waits).toEqual([]);
});
