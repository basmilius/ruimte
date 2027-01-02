import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { BrokerPeerFrameSchema, brokerHelloMessage, signalMessage, type BrokerPeerFrame, type SignalAccess, type SignalEnvelope } from '@ruimte/pulsar';
import { verifySignature } from '@ruimte/pulsar/verify-node';
import { generateKeyPair, signMessage } from '../auth/keys.ts';
import { turnOver } from '../testing/settle.ts';
import { BrokerRelay, weriftIceServers } from './broker-relay.ts';
import { SignalGate } from './signal-gate.ts';
import { OFFER, signedSignal } from './test-helpers.ts';

const BROKER_URL = 'ws://broker.test:4400';
const NONCE = 'n'.repeat(32);

class FakeSocket {
    readonly sent: BrokerPeerFrame[] = [];
    closed = false;
    onopen: (() => void) | null = null;
    onmessage: ((message: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;

    send(frame: string): void {
        this.sent.push(BrokerPeerFrameSchema.parse(JSON.parse(frame)));
    }

    close(): void {
        this.closed = true;
    }

    ping: () => void = () => undefined;

    addEventListener(_type: 'ping', listener: () => void): void {
        this.ping = listener;
    }

    deliver(frame: unknown): void {
        this.onmessage?.({ data: JSON.stringify(frame) });
    }
}

/* Steps the fake clock a millisecond at a time; the bound is fake time, well past the longest backoff with its jitter. */
async function waitUntil(ready: () => boolean): Promise<void> {
    await turnOver();
    for (let elapsed = 0; !ready(); elapsed++) {
        if (elapsed > 100) {
            throw new Error('Not ready within 100 ms of fake time');
        }
        jest.advanceTimersByTime(1);
        await turnOver();
    }
}

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    jest.useRealTimers();
});

const quiet = { log: () => undefined, warn: () => undefined };

let clock = 0;

type Machine = ReturnType<typeof generateKeyPair>;

async function connect(machine: Machine, gate: SignalGate, extra: Partial<ConstructorParameters<typeof BrokerRelay>[0]> = {}) {
    const sockets: FakeSocket[] = [];
    const relay = new BrokerRelay({
        url: BROKER_URL,
        publicKey: machine.publicKey,
        sign: (message) => signMessage(machine.privateKey, message),
        gate,
        createSocket: () => {
            const socket = new FakeSocket();
            sockets.push(socket);
            return socket as unknown as WebSocket;
        },
        backoffMinMs: 10,
        backoffMaxMs: 20,
        log: quiet,
        now: () => clock,
        ...extra
    });
    await relay.publish();
    const socket = sockets[0]!;
    socket.onopen?.();
    socket.deliver({ type: 'challenge', broker: 'broker.test:4400', nonce: NONCE });
    await turnOver();
    socket.deliver({ type: 'ready' });
    return { relay, socket, sockets };
}

async function setup(
    admitStatement?: (publicKey: string, access: SignalAccess) => Promise<'admitted' | 'refused'>,
    log: Pick<Console, 'log' | 'warn'> = quiet
) {
    const machine = generateKeyPair();
    const paired = generateKeyPair();
    const pairedKeys = new Set([paired.publicKey]);
    const received: SignalEnvelope[] = [];
    const replies: Array<(envelope: SignalEnvelope) => void> = [];
    const gate = new SignalGate({
        publicKey: machine.publicKey,
        isPaired: async (publicKey) => pairedKeys.has(publicKey),
        ...(admitStatement ? { admitStatement } : {}),
        receive: (envelope, reply) => {
            received.push(envelope);
            replies.push(reply);
        },
        log,
        now: () => clock
    });
    const { relay, socket, sockets } = await connect(machine, gate, { log });
    expect(socket.sent[0]).toEqual({ type: 'hello', role: 'machine', publicKey: machine.publicKey });
    const prove = socket.sent[1] as Extract<BrokerPeerFrame, { type: 'prove' }>;
    expect(verifySignature(machine.publicKey, brokerHelloMessage('broker.test:4400', 'machine', machine.publicKey, NONCE), prove.signature)).toBe(true);
    // Every announcement asks for ICE servers straight away.
    expect(socket.sent[2]).toEqual({ type: 'ice', id: expect.stringMatching(/^ice-/) });
    socket.sent.splice(2, 1);
    return { relay, machine, paired, pairedKeys, sockets, socket, received, replies };
}

function relayedFrom(from: { publicKey: string; privateKey: string }, to: string, envelope: SignalEnvelope, signer = from) {
    return { type: 'relayed', ...signedSignal(from, to, envelope, signer) };
}

const ACCESS: SignalAccess = {
    statement: { machineId: 'm', clientPublicKey: 'A'.repeat(43), nonce: 'n'.repeat(22), issuedAt: 0, expiresAt: 1, signature: 's'.repeat(86) },
    label: 'Laptop'
};

const TURN = { urls: ['turn:turn.example.com:3478?transport=udp', 'turn:turn.example.com:3478?transport=tcp'], username: '1:m-x', credential: 'one' };

describe('BrokerRelay and ICE servers', () => {
    const lastIce = (socket: FakeSocket) => socket.sent.filter((frame) => frame.type === 'ice').at(-1) as Extract<BrokerPeerFrame, { type: 'ice' }> | undefined;

    const withIceRequest = (onSettled?: () => void) => {
        clock = 1_000_000;
        const machine = generateKeyPair();
        const gate = new SignalGate({ publicKey: machine.publicKey, isPaired: async () => true, receive: () => undefined });
        return connect(machine, gate, onSettled === undefined ? {} : { onSettled });
    };

    test('asks after ready, keeps the servers, and asks again with a third of their lifetime left', async () => {
        const { relay, socket } = await withIceRequest();
        const first = lastIce(socket)!;
        expect(relay.iceServers()).toEqual([]);
        socket.deliver({ type: 'ice', id: first.id, servers: [{ urls: 'stun:turn.example.com:3478' }, TURN], expiresAt: clock + 90_000 });
        expect(relay.iceServers()).toEqual([
            { urls: 'stun:turn.example.com:3478' },
            { urls: 'turn:turn.example.com:3478?transport=udp', username: '1:m-x', credential: 'one' }
        ]);

        jest.advanceTimersByTime(59_999);
        expect(socket.sent.filter((frame) => frame.type === 'ice')).toHaveLength(1);
        jest.advanceTimersByTime(1);
        const second = lastIce(socket)!;
        expect(second.id).not.toBe(first.id);

        // An answer to a question nobody asked any more changes nothing.
        socket.deliver({ type: 'ice', id: first.id, servers: [], expiresAt: null });
        expect(relay.iceServers()).toHaveLength(2);
        socket.deliver({ type: 'ice', id: second.id, servers: [{ ...TURN, credential: 'two' }], expiresAt: clock + 90_000 });
        expect(relay.iceServers()).toEqual([{ urls: 'turn:turn.example.com:3478?transport=udp', username: '1:m-x', credential: 'two' }]);

        // Past the expiry the credentials are worth nothing, and an attempt gets none rather than a refusal from the TURN server.
        clock += 90_000;
        expect(relay.iceServers()).toEqual([]);
        await relay.stop();
    });

    test('a refusal is asked again after the wait it names, and a lost broker keeps the credentials it gave', async () => {
        const { relay, socket, sockets } = await withIceRequest();
        socket.deliver({ type: 'rate-limited', scope: 'key', retryAfterMs: 5_000, id: lastIce(socket)!.id });
        expect(socket.closed).toBe(false);
        jest.advanceTimersByTime(5_000);
        const retried = lastIce(socket)!;
        socket.deliver({ type: 'error', code: 'internal', message: 'no secret', id: retried.id });
        jest.advanceTimersByTime(60_000);
        const again = lastIce(socket)!;
        expect(again.id).not.toBe(retried.id);
        socket.deliver({ type: 'ice', id: again.id, servers: [TURN], expiresAt: clock + 3_600_000 });

        socket.onclose?.();
        expect(relay.iceServers()).toHaveLength(1);
        await waitUntil(() => sockets.length === 2);
        await relay.stop();
    });

    test('the reach check hears once per connection, on the first answer about ICE, and sees every server', async () => {
        let settled = 0;
        const { relay, socket } = await withIceRequest(() => {
            settled += 1;
        });
        expect(settled).toBe(0);
        socket.deliver({ type: 'ice', id: lastIce(socket)!.id, servers: [TURN], expiresAt: clock + 90_000 });
        expect(settled).toBe(1);
        expect(relay.grantedIceServers()).toEqual([TURN]);
        jest.advanceTimersByTime(60_000);
        socket.deliver({ type: 'ice', id: lastIce(socket)!.id, servers: [TURN], expiresAt: clock + 90_000 });
        expect(settled).toBe(1);
        await relay.stop();
    });

    test('werift gets every STUN URL and one TURN URL, UDP first', () => {
        expect(
            weriftIceServers([
                { urls: 'stun:stun.example.com:3478' },
                {
                    urls: ['turns:turn.example.com:5349?transport=tcp', 'turn:turn.example.com:3478?transport=tcp', 'turn:turn.example.com:3478?transport=udp'],
                    username: 'u',
                    credential: 'c'
                }
            ])
        ).toEqual([{ urls: 'stun:stun.example.com:3478' }, { urls: 'turn:turn.example.com:3478?transport=udp', username: 'u', credential: 'c' }]);
        expect(weriftIceServers([{ urls: ['turns:turn.example.com:5349'], username: 'u', credential: 'c' }])).toEqual([
            { urls: 'turns:turn.example.com:5349', username: 'u', credential: 'c' }
        ]);
        expect(weriftIceServers([])).toEqual([]);
    });
});

describe('BrokerRelay and a silent broker', () => {
    const SILENT = `The broker went silent; reconnecting to ${BROKER_URL}`;
    const SLEPT = `This machine slept, so the broker connection is stale; reconnecting to ${BROKER_URL}`;

    const awake = (ms: number) => jest.advanceTimersByTime(ms);

    /* The wall clock moves on and no timer runs, as on a machine that sleeps. */
    const sleep = (ms: number) => jest.setSystemTime(Date.now() + ms);

    const connectLogged = async (addresses: () => string[] = () => []) => {
        const logs: string[] = [];
        const warnings: string[] = [];
        const machine = generateKeyPair();
        const gate = new SignalGate({ publicKey: machine.publicKey, isPaired: async () => true, receive: () => undefined });

        const connected = await connect(machine, gate, {
            addresses,
            log: { log: (line: string) => logs.push(line), warn: (line: string) => warnings.push(line) }
        });
        logs.length = 0;

        return { ...connected, logs, warnings };
    };

    test('a broker that says nothing while the machine is awake is warned about', async () => {
        const { relay, socket, logs, warnings } = await connectLogged();
        awake(90_000);
        expect(socket.closed).toBe(false);
        awake(15_000);
        expect(socket.closed).toBe(true);
        expect(warnings).toEqual([SILENT]);
        expect(logs).toEqual([]);
        await relay.stop();
    });

    test.each([
        ['one long sleep', [600_000], 15_000],
        ['several short sleeps', [20_000, 20_000, 20_000], 15_000],
        ['one short sleep, found by a later check that is on time,', [60_000], 45_000]
    ])('a silence after %s is logged and not warned about, and the machine reconnects', async (_name, sleeps, awakeMs) => {
        const { relay, socket, sockets, logs, warnings } = await connectLogged();

        for (const ms of sleeps) {
            sleep(ms);
            awake(awakeMs);
        }

        expect(socket.closed).toBe(true);
        expect(logs).toEqual([SLEPT]);
        expect(warnings).toEqual([]);
        await waitUntil(() => sockets.length === 2);
        await relay.stop();
    });

    test('a machine that lost an address announces itself again at the next check, and one that gained an address stays', async () => {
        let addresses = ['192.168.1.20'];
        const { relay, socket, sockets, logs, warnings } = await connectLogged(() => addresses);
        addresses = ['192.168.1.20', '100.64.0.2'];
        awake(15_000);
        expect(socket.closed).toBe(false);
        addresses = ['10.0.0.7'];
        awake(15_000);
        expect(socket.closed).toBe(true);
        expect(logs).toEqual([`This machine changed networks; reconnecting to ${BROKER_URL}`]);
        expect(warnings).toEqual([]);
        await waitUntil(() => sockets.length === 2);
        // The second socket opened on the new network, so nothing is wrong with it.
        awake(15_000);
        expect(sockets[1]!.closed).toBe(false);
        await relay.stop();
    });

    test('a reconnect that fails after a sleep is warned about', async () => {
        const { relay, sockets, logs, warnings } = await connectLogged();
        sleep(600_000);
        awake(15_000);
        await waitUntil(() => sockets.length === 2);
        sockets[1]!.onclose?.();
        expect(logs).toEqual([SLEPT]);
        expect(warnings).toEqual([`The broker closed the connection; reconnecting to ${BROKER_URL}`]);
        await relay.stop();
    });

    test.each([
        ['before', 0],
        ['after', 15_000]
    ])('a ping %s the first check after a sleep makes the silence that follows a real one', async (_name, awakeMs) => {
        const { relay, socket, logs, warnings } = await connectLogged();
        sleep(60_000);
        awake(awakeMs);
        socket.ping();
        awake(105_000);
        expect(warnings).toEqual([SILENT]);
        expect(logs).toEqual([]);
        await relay.stop();
    });
});

describe('BrokerRelay', () => {
    test('announces with the machine key, hands a paired signal to the answer code and signs the reply back', async () => {
        const { relay, machine, paired, socket, received, replies } = await setup();
        socket.deliver(relayedFrom(paired, machine.publicKey, OFFER));
        await waitUntil(() => received.length === 1);
        expect(received[0]).toEqual(OFFER);

        const answer: SignalEnvelope = { connectionId: OFFER.connectionId, signal: { kind: 'answer', sdp: 'v=0\r\na=fingerprint:sha-256 BB' } };
        replies[0]!(answer);
        await waitUntil(() => socket.sent.length === 3);
        const frame = socket.sent[2] as Extract<BrokerPeerFrame, { type: 'relay' }>;
        expect(frame.to).toBe(paired.publicKey);
        expect(frame.envelope).toEqual(answer);
        expect(verifySignature(machine.publicKey, signalMessage(machine.publicKey, paired.publicKey, answer), frame.signature)).toBe(true);
        await relay.stop();
    });

    test('a signature that does not verify gets nothing at all, not even a refusal', async () => {
        const { relay, machine, paired, socket, received } = await setup();
        socket.deliver(relayedFrom(paired, machine.publicKey, OFFER, generateKeyPair()));
        // Signed for another receiver: the same bytes do not verify for this machine.
        socket.deliver(relayedFrom(paired, generateKeyPair().publicKey, OFFER));
        await turnOver();
        expect(received).toEqual([]);
        expect(socket.sent).toHaveLength(2);
        await relay.stop();
    });

    test('a key nobody paired gets one signed not-paired for its offer, and no peer connection', async () => {
        const { relay, machine, socket, received } = await setup();
        const stranger = generateKeyPair();
        socket.deliver(relayedFrom(stranger, machine.publicKey, OFFER));
        await waitUntil(() => socket.sent.length === 3);
        const frame = socket.sent[2] as Extract<BrokerPeerFrame, { type: 'relay' }>;
        expect(frame.to).toBe(stranger.publicKey);
        expect(frame.envelope).toEqual({ connectionId: OFFER.connectionId, signal: { kind: 'close', reason: 'not-paired' } });
        expect(verifySignature(machine.publicKey, signalMessage(machine.publicKey, stranger.publicKey, frame.envelope), frame.signature)).toBe(true);

        // Anything but an OFFER from that key is not worth an answer.
        socket.deliver(relayedFrom(stranger, machine.publicKey, { connectionId: OFFER.connectionId, signal: { kind: 'close', reason: 'done' } }));
        await turnOver();
        expect(socket.sent).toHaveLength(3);
        expect(received).toEqual([]);
        await relay.stop();
    });

    test('an attempt belongs to the key that offered it', async () => {
        const { relay, machine, paired, pairedKeys, socket, received } = await setup();
        socket.deliver(relayedFrom(paired, machine.publicKey, OFFER));
        await waitUntil(() => received.length === 1);
        // Paired as well, but not the owner of this attempt.
        const other = generateKeyPair();
        pairedKeys.add(other.publicKey);
        socket.deliver(relayedFrom(other, machine.publicKey, { connectionId: OFFER.connectionId, signal: { kind: 'close', reason: 'done' } }));
        await turnOver();
        expect(received).toHaveLength(1);
        await relay.stop();
    });

    test('a lost broker is dialed again with a backoff, and a challenge for another host is never signed', async () => {
        const { relay, sockets, socket, machine } = await setup();
        socket.onclose?.();
        await waitUntil(() => sockets.length === 2);
        const second = sockets[1]!;
        second.onopen?.();
        second.deliver({ type: 'challenge', broker: 'elsewhere.test', nonce: NONCE });
        await turnOver();
        expect(second.sent).toEqual([{ type: 'hello', role: 'machine', publicKey: machine.publicKey }]);
        expect(second.closed).toBe(true);
        await waitUntil(() => sockets.length === 3);
        await relay.stop();
        expect(sockets[2]!.closed).toBe(true);
    });

    test('a URL that opens no socket is warned about once and tried again', async () => {
        const machine = generateKeyPair();
        const warnings: string[] = [];
        let tries = 0;
        const relay = new BrokerRelay({
            url: BROKER_URL,
            publicKey: machine.publicKey,
            sign: (message) => signMessage(machine.privateKey, message),
            gate: new SignalGate({ publicKey: machine.publicKey, isPaired: async () => true, receive: () => undefined }),
            createSocket: () => {
                tries++;
                throw new SyntaxError('URL has fragment component');
            },
            backoffMinMs: 10,
            backoffMaxMs: 20,
            log: { log: () => undefined, warn: (line: string) => warnings.push(line) }
        });
        await relay.publish();
        await waitUntil(() => tries === 3);
        await relay.stop();

        expect(warnings).toEqual([`The broker URL does not open: URL has fragment component; reconnecting to ${BROKER_URL}`]);
    });

    test('an offer with a statement the gate takes pairs the key before it is answered, and one it refuses gets the reason', async () => {
        const verdicts = new Map<string, 'admitted' | 'refused'>();
        const asked: string[] = [];
        const { relay, machine, pairedKeys, socket, received } = await setup(async (publicKey, carried) => {
            asked.push(`${publicKey}:${carried.label}`);
            const verdict = verdicts.get(publicKey) ?? 'refused';
            if (verdict === 'admitted') {
                pairedKeys.add(publicKey);
            }
            return verdict;
        });
        const newcomer = generateKeyPair();
        verdicts.set(newcomer.publicKey, 'admitted');
        const carrying: SignalEnvelope = { connectionId: 'attempt-0002', signal: { kind: 'offer', sdp: 'v=0', access: ACCESS } };
        socket.deliver(relayedFrom(newcomer, machine.publicKey, carrying));
        await waitUntil(() => received.length === 1);
        expect(asked).toEqual([`${newcomer.publicKey}:Laptop`]);

        const refusedOutright = generateKeyPair();
        socket.deliver(relayedFrom(refusedOutright, machine.publicKey, { ...carrying, connectionId: 'attempt-0004' }));
        await waitUntil(() => socket.sent.length === 3);
        const reasons = socket.sent.slice(2).map((frame) => {
            const relayFrame = frame as Extract<BrokerPeerFrame, { type: 'relay' }>;
            return [relayFrame.to, relayFrame.envelope.signal.kind === 'close' ? relayFrame.envelope.signal.reason : null];
        });
        expect(reasons).toEqual([[refusedOutright.publicKey, 'not-paired']]);
        expect(received).toHaveLength(1);

        // A key that is paired already is never asked about the statement it carries.
        const before = asked.length;
        socket.deliver(relayedFrom(newcomer, machine.publicKey, { ...carrying, connectionId: 'attempt-0005' }));
        await waitUntil(() => received.length === 2);
        expect(asked).toHaveLength(before);
        await relay.stop();
    });

    test('a store that throws under a statement is logged, and the relay carries on', async () => {
        const warnings: string[] = [];
        const { relay, machine, paired, socket, received } = await setup(
            async () => {
                throw new Error('ENOSPC: no space left on device');
            },
            { log: () => undefined, warn: (...parts: unknown[]) => warnings.push(parts.join(' ')) }
        );
        socket.deliver(
            relayedFrom(generateKeyPair(), machine.publicKey, { connectionId: 'attempt-0006', signal: { kind: 'offer', sdp: 'v=0', access: ACCESS } })
        );
        await waitUntil(() => warnings.length === 1);
        expect(warnings[0]).toContain('ENOSPC');

        socket.deliver(relayedFrom(paired, machine.publicKey, OFFER));
        await waitUntil(() => received.length === 1);
        await relay.stop();
    });
});
