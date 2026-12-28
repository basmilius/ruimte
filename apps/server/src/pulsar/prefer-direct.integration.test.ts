import { afterEach, beforeEach, expect, test } from 'bun:test';
import { createSocket, type Socket } from 'node:dgram';
import type { SignalEnvelope } from '@ruimte/pulsar';
import { RTCPeerConnection } from 'werift';
import { AuthStore } from '../auth/auth-store.ts';
import { Handshake } from '../auth/handshake.ts';
import { generateKeyPair, signMessage } from '../auth/keys.ts';
import { realTimers, type Timers } from '../timers.ts';
import { authenticateChannel } from './channel-auth.ts';
import { AUTHENTICATED_FRAME_CHARS } from './data-channel.ts';
import { DirectClient } from './direct-client.ts';
import { DirectPeers } from './peers.ts';

/* Both ends over real sockets, each knowing the other only by two paths the test forwards itself: a relay, and later a direct one. */

const DAEMON_ID = 'daemon-prefer-direct';
const SECRET = 'the-local-secret-of-this-home';
const HOST = '127.0.0.1';
const MESSAGES = 400;
const key = generateKeyPair();

// The holding time and the probes at a tenth of their length, so the way back and the release fit in a test.
const fastTimers: Timers = { set: (run, ms) => realTimers.set(run, ms / 10) };

async function bound(): Promise<Socket> {
    const socket = createSocket('udp4');
    await new Promise<void>((resolve) => socket.bind(0, HOST, resolve));

    return socket;
}

/* A way between the two ends: what arrives on one socket leaves the other, so each end sees an address of the path. */
class Path {
    carried = 0;
    blocked = false;
    readonly facingMachine: Socket;
    readonly facingClient: Socket;

    private constructor(facingMachine: Socket, facingClient: Socket) {
        this.facingMachine = facingMachine;
        this.facingClient = facingClient;
    }

    static async open(): Promise<Path> {
        return new Path(await bound(), await bound());
    }

    connect(machinePort: number, clientPort: number): void {
        this.facingMachine.on('message', (bytes) => this.forward(this.facingClient, bytes, clientPort));
        this.facingClient.on('message', (bytes) => this.forward(this.facingMachine, bytes, machinePort));
    }

    close(): void {
        this.facingMachine.close();
        this.facingClient.close();
    }

    private forward(from: Socket, bytes: Buffer, port: number): void {
        if (!this.blocked) {
            this.carried += 1;
            from.send(bytes, port, HOST);
        }
    }
}

function candidateLine(type: 'relay' | 'srflx', port: number): string {
    return `candidate:${type}1 1 udp ${type === 'relay' ? 41_885_695 : 1_686_052_607} ${HOST} ${port} typ ${type} raddr ${HOST} rport 9`;
}

/* The port behind the loopback route, and the description with only the relay path in it. */
function throughRelay(sdp: string, relayPort: number): { port: number; sdp: string } {
    const lines = sdp.split('\r\n');
    const own = lines.find((line) => line.startsWith('a=candidate:') && line.includes(` ${HOST} `) && line.includes(' typ host'));

    if (own === undefined) {
        throw new Error('No loopback route in the description');
    }

    const kept = lines.filter((line) => !line.startsWith('a=candidate:') && line !== 'a=end-of-candidates');
    const at = kept.findIndex((line) => line.startsWith('a=ice-ufrag:'));
    kept.splice(at, 0, `a=${candidateLine('relay', relayPort)}`);

    return { port: Number(own.split(' ')[5]), sdp: kept.join('\r\n') };
}

let relay: Path;
let direct: Path;
let peers: DirectPeers;
let client: DirectClient;
let logged: string[];
let heard: string[];
let toMachine: (envelope: SignalEnvelope) => void;
let toClient: (envelope: SignalEnvelope) => void;

/* Resolves once the machine logged a line with this in it. */
async function logs(part: string): Promise<void> {
    while (!logged.some((line) => line.includes(part))) {
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
}

/* Tells both ends of the direct path, as a trickled route. */
function offerDirectPath(): void {
    const { connectionId } = client;
    toMachine({
        connectionId,
        signal: { kind: 'candidate', candidate: candidateLine('srflx', direct.facingMachine.address().port), sdpMid: '0', sdpMLineIndex: 0 }
    });
    toClient({
        connectionId,
        signal: { kind: 'candidate', candidate: candidateLine('srflx', direct.facingClient.address().port), sdpMid: '0', sdpMLineIndex: 0 }
    });
}

beforeEach(async () => {
    relay = await Path.open();
    direct = await Path.open();
    logged = [];
    heard = [];
    let machinePort = 0;
    let clientPort = 0;
    const loopback = (config: ConstructorParameters<typeof RTCPeerConnection>[0]) =>
        new RTCPeerConnection({ ...config, iceInterfaceAddresses: { udp4: HOST }, iceUseIpv6: false, iceAdditionalHostAddresses: [HOST] });
    const handshake = new Handshake(new AuthStore('/nonexistent'), {
        id: DAEMON_ID,
        publicKey: key.publicKey,
        sign: (message) => signMessage(key.privateKey, message)
    });

    peers = new DirectPeers({
        iceServers: () => [],
        portRange: null,
        hostAddresses: [],
        ipv6Routes: async () => null,
        createPeer: loopback,
        routeTimers: fastTimers,
        log: { log: (line: string) => logged.push(line), warn: () => undefined },
        authenticate: (channel, binding) =>
            authenticateChannel({ channel, binding, handshake, daemonId: DAEMON_ID, localSecret: SECRET, reachability: 'lan', timeoutMs: 5_000 }),
        // Every message goes back, so both directions carry the transfer.
        open: (channel) => channel.receiveWith((frame) => channel.send(frame), AUTHENTICATED_FRAME_CHARS)
    });

    toClient = (envelope) => client.receiveSignal(envelope);
    toMachine = (envelope) =>
        peers.receive(envelope, (reply) => {
            if (reply.signal.kind === 'answer') {
                const { port, sdp } = throughRelay(reply.signal.sdp, relay.facingClient.address().port);
                machinePort = port;
                relay.connect(machinePort, clientPort);
                direct.connect(machinePort, clientPort);
                toClient({ ...reply, signal: { kind: 'answer', sdp } });
            } else if (reply.signal.kind === 'close') {
                toClient(reply);
            }
        });

    client = new DirectClient({
        credential: { kind: 'secret', secret: SECRET, daemonId: DAEMON_ID },
        timeoutMs: 10_000,
        createPeer: loopback,
        routeTimers: fastTimers,
        signal: (envelope) => {
            if (envelope.signal.kind === 'offer') {
                const { port, sdp } = throughRelay(envelope.signal.sdp, relay.facingMachine.address().port);
                clientPort = port;
                toMachine({ ...envelope, signal: { kind: 'offer', sdp } });
            }
        }
    });
    client.onFrame((frame) => heard.push(frame));
});

afterEach(() => {
    client.close();
    peers.closeAll();
    relay.close();
    direct.close();
});

test('a transfer that starts on the relay goes on over the direct route without losing or swapping a message', async () => {
    await client.open();
    expect(logged.at(-1)).toContain('host to relay');

    const sent = Array.from({ length: MESSAGES }, (_, index) => JSON.stringify({ index, text: 'x'.repeat(2_000) }));

    for (const [index, message] of sent.entries()) {
        if (index === MESSAGES / 4) {
            offerDirectPath();
        }

        client.send(message);

        if (index % 20 === 0) {
            await new Promise((resolve) => setTimeout(resolve, 5));
        }
    }

    await logs('moved off the relay');

    while (heard.length < sent.length) {
        await new Promise((resolve) => setTimeout(resolve, 10));
    }

    expect(heard).toEqual(sent);

    // The relay still carries a check now and then, so only its absence shows which way the messages go.
    relay.blocked = true;
    client.send(sent[0]!);

    while (heard.length === sent.length) {
        await new Promise((resolve) => setTimeout(resolve, 10));
    }

    expect(heard.at(-1)).toBe(sent[0]!);
}, 20_000);

test('a direct route that goes away sends the connection back to the relay', async () => {
    await client.open();
    offerDirectPath();
    await logs('moved off the relay');
    direct.blocked = true;
    await logs('went back to the relay');
    client.send('"still here"');

    while (heard.length === 0) {
        await new Promise((resolve) => setTimeout(resolve, 10));
    }

    expect(heard).toEqual(['"still here"']);
    expect(logged.some((line) => line.includes(' ended: '))).toBe(false);
}, 20_000);

test('a connection without a direct route stays on the relay and works', async () => {
    await client.open();
    await logs('stays on the relay (0 direct routes tried, the client was heard on 0)');
    client.send('"over the relay"');

    while (heard.length === 0) {
        await new Promise((resolve) => setTimeout(resolve, 10));
    }

    expect(heard).toEqual(['"over the relay"']);
}, 20_000);
