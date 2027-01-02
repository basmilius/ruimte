import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { BrokerPeerFrameSchema, brokerHelloMessage, signalMessage, type BrokerPeerFrame, type SignalAccess, type SignalEnvelope } from '@ruimte/pulsar';
import type { ClientKey } from '@/endpoint/client-key';
import { FakeSocket, newKey, verifies } from '../../testing/fake-socket';
import { BROKER_IDLE_MS, BROKER_REUSE_ANSWER_MS, BrokerSockets, brokerSignaling } from './broker-signaling';
import type { Signal, SignalingEvents } from './signaling';

const BROKER_URL = 'wss://broker.example.com';
const NONCE = 'n'.repeat(32);
const NOW = Date.UTC(2026, 9, 1);

function settle(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

function setup(access?: (key: ClientKey) => Promise<SignalAccess>) {
    const client = newKey();
    const machine = newKey();
    const sockets: FakeSocket<BrokerPeerFrame>[] = [];
    const timers = new Set<{ ms: number; run: () => void }>();
    const after = (ms: number, run: () => void) => {
        const timer = { ms, run };
        timers.add(timer);
        return () => void timers.delete(timer);
    };
    /* Runs the timers that were set for this long. */
    const pass = (ms: number): void => {
        for (const timer of [...timers].filter((each) => each.ms === ms)) {
            timers.delete(timer);
            timer.run();
        }
    };
    const brokers = new BrokerSockets(() => {
        const socket = new FakeSocket((frame) => BrokerPeerFrameSchema.parse(JSON.parse(frame)));
        sockets.push(socket);
        return socket as unknown as WebSocket;
    }, after);
    const key: ClientKey = { publicKey: client.publicKey, sign: async (message) => client.sign(message) };
    const open = brokerSignaling({
        brokerUrl: BROKER_URL,
        machineKey: machine.publicKey,
        key: async () => key,
        verify: verifies,
        sockets: brokers,
        ...(access ? { access } : {})
    });
    const attempt = (connectionId: string) => {
        const log = { ready: 0, iceServers: [] as unknown[], signals: [] as Signal[], failures: [] as string[], absent: false };
        const events: SignalingEvents = {
            ready: (iceServers) => {
                log.ready += 1;
                log.iceServers.push(iceServers);
            },
            signal: (signal) => log.signals.push(signal),
            fail: (reason, absent) => {
                log.failures.push(reason);
                log.absent = absent === true;
            }
        };
        return { signaling: open(connectionId, events), log };
    };
    const warm = (): (() => void) => open.warm!();
    /* Opens the broker socket and walks it through the announcement and the question for ICE servers, answered with `servers`. */
    const announce = async (servers: unknown[] = []): Promise<FakeSocket<BrokerPeerFrame>> => {
        await settle();
        const socket = sockets.at(-1)!;
        socket.onopen?.();
        socket.deliver({ type: 'challenge', broker: 'broker.example.com', nonce: NONCE });
        await settle();
        socket.deliver({ type: 'ready' });
        await settle();
        const ice = socket.sent.at(-1) as Extract<BrokerPeerFrame, { type: 'ice' }>;
        expect(ice.type).toBe('ice');
        socket.deliver({ type: 'ice', id: ice.id, servers, expiresAt: servers.length > 0 ? NOW + 3_600_000 : null });
        await settle();
        return socket;
    };
    const answerFrom = (signer: { publicKey: string; sign(message: string): string }, envelope: SignalEnvelope) => ({
        type: 'relayed',
        from: machine.publicKey,
        envelope,
        signature: signer.sign(signalMessage(machine.publicKey, client.publicKey, envelope))
    });
    return { client, machine, sockets, brokers, attempt, warm, announce, answerFrom, pass };
}

describe('brokerSignaling', () => {
    beforeEach(() => setSystemTime(NOW));
    afterEach(() => setSystemTime());

    test('a socket opened early signs in only once an attempt needs it, and goes when none does', async () => {
        const { sockets, attempt, warm } = setup();
        const release = warm();
        await settle();
        const [socket] = sockets;
        socket!.onopen?.();
        socket!.deliver({ type: 'challenge', broker: 'broker.example.com', nonce: NONCE });
        await settle();
        expect(socket!.sent.map((frame) => frame.type)).toEqual(['hello']);

        attempt('attempt-0001');
        await settle();
        expect(socket!.sent.map((frame) => frame.type)).toEqual(['hello', 'prove', 'ice']);
        release();
        expect(socket!.closed).toBe(false);
        expect(sockets).toHaveLength(1);

        const unused = setup();
        const letGo = unused.warm();
        await settle();
        letGo();
        expect(unused.sockets[0]!.closed).toBe(true);
    });

    test('announces the client key, signs the offer for the machine, and passes on an answer the machine signed', async () => {
        const { client, machine, attempt, announce, answerFrom, pass } = setup();
        const { signaling, log } = attempt('attempt-0001');
        const socket = await announce();
        expect(socket.sent[0]).toEqual({ type: 'hello', role: 'client', publicKey: client.publicKey });
        const prove = socket.sent[1] as Extract<BrokerPeerFrame, { type: 'prove' }>;
        expect(await verifies(client.publicKey, brokerHelloMessage('broker.example.com', 'client', client.publicKey, NONCE), prove.signature)).toBe(true);
        expect(log.ready).toBe(1);

        signaling.send({ kind: 'offer', sdp: 'v=0' });
        await settle();
        const relay = socket.sent[3] as Extract<BrokerPeerFrame, { type: 'relay' }>;
        expect(relay.to).toBe(machine.publicKey);
        expect(relay.envelope).toEqual({ connectionId: 'attempt-0001', signal: { kind: 'offer', sdp: 'v=0' } });
        expect(await verifies(client.publicKey, signalMessage(client.publicKey, machine.publicKey, relay.envelope), relay.signature)).toBe(true);

        // Another attempt's answer is none of this one's business.
        socket.deliver(answerFrom(machine, { connectionId: 'attempt-other', signal: { kind: 'answer', sdp: 'v=1' } }));
        socket.deliver(answerFrom(machine, { connectionId: 'attempt-0001', signal: { kind: 'answer', sdp: 'v=0 answer' } }));
        await settle();
        expect(log.signals).toEqual([{ kind: 'answer', sdp: 'v=0 answer' }]);
        expect(log.failures).toEqual([]);

        signaling.close();
        pass(BROKER_IDLE_MS);
        expect(socket.closed).toBe(true);
    });

    test('the word that an offer is withdrawn still leaves after the attempt closed', async () => {
        const { attempt, announce, pass } = setup();
        const { signaling } = attempt('attempt-0001');
        const socket = await announce();
        signaling.send({ kind: 'offer', sdp: 'v=0' });
        await settle();

        signaling.send({ kind: 'close', reason: 'done' });
        signaling.close();
        await settle();
        expect(socket.sent.at(-1)).toMatchObject({ type: 'relay', envelope: { connectionId: 'attempt-0001', signal: { kind: 'close', reason: 'done' } } });
        pass(BROKER_IDLE_MS);
        expect(socket.closed).toBe(true);
    });

    test('an answer the machine did not sign ends the attempt instead of reaching the peer connection', async () => {
        const { attempt, announce, answerFrom } = setup();
        const { log } = attempt('attempt-0001');
        const socket = await announce();
        socket.deliver(answerFrom(newKey(), { connectionId: 'attempt-0001', signal: { kind: 'answer', sdp: 'v=0' } }));
        await settle();
        expect(log.signals).toEqual([]);
        expect(log.failures).toEqual(['Something claims to be this machine but cannot prove it, so Ruimte did not connect']);
    });

    test('a machine that is not on the broker is said in so many words', async () => {
        const { attempt, announce } = setup();
        const { signaling, log } = attempt('attempt-0001');
        const socket = await announce();
        signaling.send({ kind: 'offer', sdp: 'v=0' });
        await settle();
        const relay = socket.sent[3] as Extract<BrokerPeerFrame, { type: 'relay' }>;
        socket.deliver({ type: 'error', code: 'not-connected', message: 'Nobody with that key is connected', id: relay.id });
        await settle();
        expect(log.failures).toEqual(['The machine is not connected through your account. Turn on its connection service.']);
        expect(log.absent).toBe(true);
    });

    test.each([
        { refusal: { type: 'rate-limited', scope: 'key', retryAfterMs: 1_000 }, reason: 'Too many attempts from this device' },
        { refusal: { type: 'error', code: 'not-connected', message: 'Nobody with that key is connected' }, reason: 'The machine is not connected' }
    ])('a candidate refused as $refusal.type leaves the attempt alive, an offer refused the same way ends it', async ({ refusal, reason }) => {
        const { machine, attempt, announce, answerFrom } = setup();
        const { signaling, log } = attempt('attempt-0001');
        const socket = await announce();
        const lastRelay = () => socket.sent.at(-1) as Extract<BrokerPeerFrame, { type: 'relay' }>;

        signaling.send({ kind: 'candidate', candidate: 'candidate:1 1 udp 1 192.0.2.10 50000 typ host', sdpMid: '0', sdpMLineIndex: 0 });
        await settle();
        expect(lastRelay().envelope.signal.kind).toBe('candidate');
        socket.deliver({ ...refusal, id: lastRelay().id });
        await settle();
        expect(log.failures).toEqual([]);
        socket.deliver(answerFrom(machine, { connectionId: 'attempt-0001', signal: { kind: 'answer', sdp: 'v=0' } }));
        await settle();
        expect(log.signals).toHaveLength(1);

        signaling.send({ kind: 'offer', sdp: 'v=0' });
        await settle();
        socket.deliver({ ...refusal, id: lastRelay().id });
        await settle();
        expect(log.failures).toEqual([expect.stringContaining(reason)]);
    });

    test('a frame the broker drops for the pace of the address ends only an attempt whose offer may be that frame, and the socket stays', async () => {
        const { sockets, machine, attempt, announce, answerFrom } = setup();
        const [answered, delivered, unknown, gathering] = ['attempt-0001', 'attempt-0002', 'attempt-0003', 'attempt-0005'].map((id) => attempt(id));
        const attempts = [answered!, delivered!, unknown!, gathering!];
        const socket = await announce();

        for (const { signaling } of attempts.slice(0, 3)) {
            signaling.send({ kind: 'offer', sdp: 'v=0' });
        }

        await settle();
        const relays = socket.sent.filter((frame) => frame.type === 'relay');
        socket.deliver(answerFrom(machine, { connectionId: 'attempt-0001', signal: { kind: 'answer', sdp: 'v=0' } }));
        socket.deliver({ type: 'delivered', id: relays.find((relay) => relay.envelope.connectionId === 'attempt-0002')!.id });
        await settle();
        socket.deliver({ type: 'rate-limited', scope: 'ip', retryAfterMs: 50 });
        await settle();
        expect(attempts.map(({ log }) => log.failures)).toEqual([[], [], ['Too many attempts from this device. Trying again in 1 seconds.'], []]);
        expect(socket.closed).toBe(false);

        socket.deliver(answerFrom(machine, { connectionId: 'attempt-0001', signal: { kind: 'candidate', candidate: '', sdpMid: null, sdpMLineIndex: null } }));
        await settle();
        expect(answered!.log.signals.map((signal) => signal.kind)).toEqual(['answer', 'candidate']);

        const next = attempt('attempt-0004');
        await settle();
        expect(next.log.ready).toBe(1);
        expect(sockets).toHaveLength(1);
    });

    test('a question for ICE servers the broker dropped is asked again by the next attempt', async () => {
        const { machine, attempt, announce, answerFrom } = setup();
        const turn = { urls: ['turn:turn.example.com:3478?transport=udp'], username: '1:c-x', credential: 'y' };
        const first = attempt('attempt-0001');
        const socket = await announce([turn]);
        first.signaling.send({ kind: 'offer', sdp: 'v=0' });
        socket.deliver(answerFrom(machine, { connectionId: 'attempt-0001', signal: { kind: 'answer', sdp: 'v=0' } }));
        await settle();
        const questions = () => socket.sent.filter((frame) => frame.type === 'ice').length;

        setSystemTime(NOW + 3_600_001);
        const second = attempt('attempt-0002');
        await settle();
        expect(questions()).toBe(2);
        socket.deliver({ type: 'rate-limited', scope: 'ip', retryAfterMs: 50 });
        expect(second.log.failures).toHaveLength(1);

        attempt('attempt-0003');
        await settle();
        expect(questions()).toBe(3);
    });

    test('asks the broker for ICE servers before signals go out, and hands them to every attempt on the socket', async () => {
        const { sockets, attempt, announce } = setup();
        const turn = { urls: ['turn:turn.example.com:3478?transport=udp'], username: '1:c-x', credential: 'y' };
        const first = attempt('attempt-0001');
        const socket = await announce([turn]);
        expect(first.log.iceServers).toEqual([[turn]]);

        // A later attempt on the same socket gets the servers without asking again.
        const second = attempt('attempt-0002');
        await settle();
        expect(second.log.iceServers).toEqual([[turn]]);
        expect(sockets).toHaveLength(1);
        expect(socket.sent.filter((frame) => frame.type === 'ice')).toHaveLength(1);
    });

    test('a broker that cannot hand out servers still lets the attempt signal, on a socket no later attempt gets', async () => {
        const { sockets, attempt } = setup();
        const { signaling, log } = attempt('attempt-0001');
        await settle();
        const socket = sockets.at(-1)!;
        socket.onopen?.();
        socket.deliver({ type: 'challenge', broker: 'broker.example.com', nonce: NONCE });
        await settle();
        socket.deliver({ type: 'ready' });
        await settle();
        expect(log.ready).toBe(0);
        const ice = socket.sent.at(-1) as Extract<BrokerPeerFrame, { type: 'ice' }>;
        socket.deliver({ type: 'error', code: 'internal', message: 'The broker could not hand out ICE servers', id: ice.id });
        await settle();
        expect(log.iceServers).toEqual([[]]);
        expect(log.failures).toEqual([]);
        expect(socket.closed).toBe(false);
        // The next attempt asks for servers again, on a socket of its own.
        signaling.close();
        expect(socket.closed).toBe(true);
    });

    test('asks for ICE servers together with the proof, a round trip before the broker says it took it', async () => {
        const { sockets, attempt } = setup();
        attempt('attempt-0001');
        await settle();
        const socket = sockets[0]!;
        socket.onopen?.();
        socket.deliver({ type: 'challenge', broker: 'broker.example.com', nonce: NONCE });
        await settle();
        expect(socket.sent.map((frame) => frame.type)).toEqual(['hello', 'prove', 'ice']);
        socket.deliver({ type: 'ready' });
        await settle();
        expect(socket.sent).toHaveLength(3);
    });

    test('a new network closes an idle socket, and no later attempt gets one that is in use', async () => {
        const { sockets, brokers, attempt, announce } = setup();
        const first = attempt('attempt-0001');
        const idle = await announce();
        first.signaling.close();
        expect(idle.closed).toBe(false);
        brokers.networkChanged();
        expect(idle.closed).toBe(true);

        const second = attempt('attempt-0002');
        const old = await announce();
        brokers.networkChanged();
        expect(old.closed).toBe(false);
        const third = attempt('attempt-0003');
        const next = await announce();
        expect(sockets).toHaveLength(3);
        expect(third.log.ready).toBe(1);

        old.onclose?.();
        expect(second.log.failures).toHaveLength(1);
        expect(third.log.failures).toEqual([]);
        expect(next.closed).toBe(false);
    });

    test('a socket from the network before this one closes with its last attempt', async () => {
        const { brokers, attempt, announce } = setup();
        const { signaling } = attempt('attempt-0001');
        const socket = await announce();
        brokers.networkChanged();
        signaling.close();
        expect(socket.closed).toBe(true);
    });

    test('two attempts share one broker socket, which closes once it sat idle after the last one left', async () => {
        const { sockets, attempt, announce, pass } = setup();
        const first = attempt('attempt-0001');
        const second = attempt('attempt-0002');
        const socket = await announce();
        expect(sockets).toHaveLength(1);
        expect(first.log.ready + second.log.ready).toBe(2);
        first.signaling.close();
        expect(socket.closed).toBe(false);
        second.signaling.close();
        expect(socket.closed).toBe(false);
        pass(BROKER_IDLE_MS);
        expect(socket.closed).toBe(true);
    });

    test('retries of a machine that is away announce the key once', async () => {
        const { sockets, attempt, announce, pass } = setup();
        for (let i = 0; i < 12; i++) {
            const { signaling, log } = attempt(`attempt-${i}`);
            const socket = i === 0 ? await announce() : sockets[0]!;
            await settle();
            expect(log.ready).toBe(1);
            signaling.send({ kind: 'offer', sdp: 'v=0' });
            await settle();
            const relay = socket.sent.at(-1) as Extract<BrokerPeerFrame, { type: 'relay' }>;
            socket.deliver({ type: 'error', code: 'not-connected', message: 'Nobody with that key is connected', id: relay.id });
            await settle();
            expect(log.failures).toHaveLength(1);
            // The broker answered, so nothing waits for it any more.
            pass(BROKER_REUSE_ANSWER_MS);
            expect(socket.closed).toBe(false);
        }
        expect(sockets).toHaveLength(1);
        expect(sockets[0]!.sent.filter((frame) => frame.type === 'hello' || frame.type === 'ice')).toHaveLength(2);
    });

    test('an idle socket that went dead costs an attempt a few seconds, and the next one opens another', async () => {
        const { sockets, attempt, announce, pass } = setup();
        const first = attempt('attempt-0001');
        const socket = await announce();
        first.signaling.close();

        const second = attempt('attempt-0002');
        await settle();
        second.signaling.send({ kind: 'offer', sdp: 'v=0' });
        await settle();
        expect(second.log.failures).toEqual([]);
        pass(BROKER_REUSE_ANSWER_MS);
        expect(second.log.failures).toEqual(['Could not reach the connection service at broker.example.com']);
        expect(socket.closed).toBe(true);

        attempt('attempt-0003');
        await settle();
        expect(sockets).toHaveLength(2);
    });

    test('a socket whose idle time passed while the timers stood still is not used again', async () => {
        const { sockets, attempt, announce } = setup();
        const first = attempt('attempt-0001');
        const socket = await announce();
        first.signaling.close();
        setSystemTime(NOW + BROKER_IDLE_MS);

        attempt('attempt-0002');
        await settle();
        expect(socket.closed).toBe(true);
        expect(sockets).toHaveLength(2);
    });

    test('a broker socket that drops fails every attempt on it, and a replaced one says the broker refused', async () => {
        const { attempt, announce } = setup();
        const first = attempt('attempt-0001');
        const socket = await announce();
        socket.onclose?.();
        expect(first.log.failures).toEqual(['Could not reach the connection service at broker.example.com']);

        const second = attempt('attempt-0002');
        const next = await announce();
        next.deliver({ type: 'error', code: 'replaced', message: 'The same key announced on another socket' });
        await settle();
        expect(second.log.failures).toEqual(['The connection service refused this device: The same key announced on another socket']);
    });
    test('an offer to a machine that needs a statement carries one asked for with this client key, signed along with the offer', async () => {
        const asked: string[] = [];
        const statement = { machineId: 'm', clientPublicKey: 'A'.repeat(43), nonce: 'n'.repeat(22), issuedAt: 0, expiresAt: 1, signature: 's'.repeat(86) };
        const { client, machine, attempt, announce } = setup(async (key) => {
            asked.push(key.publicKey);
            return { statement, label: 'Laptop' };
        });
        const { signaling } = attempt('attempt-0001');
        const socket = await announce();
        signaling.send({ kind: 'offer', sdp: 'v=0' });
        signaling.send({ kind: 'candidate', candidate: '', sdpMid: null, sdpMLineIndex: null });
        await settle();
        const relays = socket.sent.filter((frame) => frame.type === 'relay') as Extract<BrokerPeerFrame, { type: 'relay' }>[];
        const offer = relays.find((relay) => relay.envelope.signal.kind === 'offer')!;
        expect(offer.envelope.signal).toEqual({ kind: 'offer', sdp: 'v=0', access: { statement, label: 'Laptop' } });
        expect(await verifies(client.publicKey, signalMessage(client.publicKey, machine.publicKey, offer.envelope), offer.signature)).toBe(true);
        expect(relays.find((relay) => relay.envelope.signal.kind === 'candidate')?.envelope.signal).not.toHaveProperty('access');
        expect(asked).toEqual([client.publicKey]);
    });

    test('an offer still waiting for its statement does not hold the broker socket once the attempt closed', async () => {
        const { attempt, announce, pass } = setup(() => new Promise(() => undefined));
        const { signaling } = attempt('attempt-0001');
        const socket = await announce();
        signaling.send({ kind: 'offer', sdp: 'v=0' });
        signaling.send({ kind: 'close', reason: 'done' });
        signaling.close();
        await settle();
        expect(socket.sent.at(-1)).toMatchObject({ type: 'relay', envelope: { signal: { kind: 'close' } } });
        pass(BROKER_IDLE_MS);
        expect(socket.closed).toBe(true);
    });

    test('an account that cannot vouch ends the attempt with why, and sends no offer', async () => {
        const { attempt, announce } = setup(async () => {
            throw new Error('Sign in first');
        });
        const { signaling, log } = attempt('attempt-0001');
        const socket = await announce();
        signaling.send({ kind: 'offer', sdp: 'v=0' });
        await settle();
        expect(log.failures).toEqual(['Your account could not confirm this device: Sign in first']);
        expect(socket.sent.filter((frame) => frame.type === 'relay')).toEqual([]);
    });
});
