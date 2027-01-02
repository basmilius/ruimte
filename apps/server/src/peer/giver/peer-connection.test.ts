import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { signalMessage, type SignalEnvelope } from '@ruimte/pulsar';
import { generateKeyPair, signMessage } from '../../auth/keys.ts';
import { openBrokerLine, type SignalLine } from './peer-connection.ts';

const own = generateKeyPair();
const machine = generateKeyPair();
const signer = { publicKey: async () => own.publicKey, sign: async (message: string) => signMessage(own.privateKey, message) };
const RealWebSocket = globalThis.WebSocket;

const sockets: FakeBroker[] = [];

/* A broker that signs in whoever asks and hands out no ICE servers. What it says about a signal is up to the test. */
class FakeBroker {
    onopen: (() => void) | null = null;
    onmessage: ((message: { data: string }) => void) | null = null;
    onerror: (() => void) | null = null;
    onclose: (() => void) | null = null;

    constructor() {
        sockets.push(this);
        queueMicrotask(() => {
            this.onopen?.();
            this.deliver({ type: 'challenge', broker: 'broker.example.com', nonce: 'n'.repeat(32) });
        });
    }

    send(raw: string): void {
        const frame = JSON.parse(raw) as { type: string; id: string };
        if (frame.type === 'prove') {
            this.deliver({ type: 'ready' });
        }
        if (frame.type === 'ice') {
            queueMicrotask(() => this.deliver({ type: 'ice', id: frame.id, servers: [], expiresAt: null }));
        }
    }

    deliver(frame: unknown): void {
        this.onmessage?.({ data: JSON.stringify(frame) });
    }

    close(): void {}
}

async function openLine(): Promise<{ socket: FakeBroker; line: SignalLine; refusals: string[] }> {
    const line = await openBrokerLine({ url: 'wss://broker.example.com', signer, machinePublicKey: machine.publicKey, timeoutMs: 1000 });
    const refusals: string[] = [];
    line.onRefused((reason) => refusals.push(reason));
    return { socket: sockets.at(-1)!, line, refusals };
}

describe('the broker as a line to one machine', () => {
    beforeEach(() => {
        globalThis.WebSocket = FakeBroker as unknown as typeof WebSocket;
    });

    afterEach(() => {
        globalThis.WebSocket = RealWebSocket;
        sockets.length = 0;
    });

    test('a refused offer ends the attempt', async () => {
        const { socket, refusals } = await openLine();
        socket.deliver({ type: 'error', code: 'not-connected', message: 'Nobody with that key is connected', id: 'relay-2' });
        expect(refusals).toEqual(['That machine is not online']);
    });

    test('a route refused after the machine answered leaves the attempt alone', async () => {
        const { socket, line, refusals } = await openLine();
        const heard: SignalEnvelope[] = [];
        line.onSignal((envelope) => heard.push(envelope));
        const envelope: SignalEnvelope = { connectionId: 'attempt-0001', signal: { kind: 'answer', sdp: 'v=0' } };
        const signature = signMessage(machine.privateKey, signalMessage(machine.publicKey, own.publicKey, envelope));
        socket.deliver({ type: 'relayed', from: machine.publicKey, envelope, signature });
        expect(heard).toEqual([envelope]);

        socket.deliver({ type: 'rate-limited', scope: 'key', retryAfterMs: 1000, id: 'relay-3' });
        socket.deliver({ type: 'rate-limited', scope: 'ip', retryAfterMs: 1000 });
        expect(refusals).toEqual([]);
    });
});
