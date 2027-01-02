import { afterEach, beforeEach, expect, test } from 'bun:test';
import { createSocket, type Socket } from 'node:dgram';
import type { IceServer, SignalEnvelope } from '@ruimte/pulsar';
import { RTCPeerConnection } from 'werift';
import { AuthStore } from '../auth/auth-store.ts';
import { Handshake } from '../auth/handshake.ts';
import { generateKeyPair, signMessage } from '../auth/keys.ts';
import { authenticateChannel } from './channel-auth.ts';
import { DirectClient } from './direct-client.ts';
import { FAKE_TURN_LOGIN, FakeTurn } from './fake-turn-test-helpers.ts';
import { DirectPeers } from './peers.ts';

/* Both ends of a direct connection over loopback, each with a place on a fake relay of its own. */

const DAEMON_ID = 'daemon-relay';
const SECRET = 'the-local-secret-of-this-home';
const key = generateKeyPair();

interface Relay {
    turn: FakeTurn;
    servers: IceServer[];
    socket: Socket;
    /* Resolves once the relay granted this. */
    grants(what: string): Promise<void>;
}

async function startRelay(): Promise<Relay> {
    const socket = createSocket('udp4');
    await new Promise<void>((resolve) => socket.bind(0, '127.0.0.1', resolve));
    const { port } = socket.address();
    const turn = new FakeTurn(['127.0.0.1', port]);
    let settle = (): void => undefined;

    socket.on('message', (bytes, remote) => {
        const reply = turn.answer(bytes, [remote.address, remote.port]);

        if (reply !== null) {
            socket.send(reply, remote.port, remote.address);
        }

        settle();
    });

    return {
        turn,
        servers: [{ urls: `turn:127.0.0.1:${port}?transport=udp`, ...FAKE_TURN_LOGIN }],
        socket,
        grants: (what) =>
            new Promise((resolve) => {
                settle = () => {
                    if (turn.granted.includes(what)) {
                        resolve();
                    }
                };
                settle();
            })
    };
}

let machineRelay: Relay;
let clientRelay: Relay;
let peers: DirectPeers;
let client: DirectClient;
let logged: string[];

beforeEach(async () => {
    machineRelay = await startRelay();
    clientRelay = await startRelay();
    logged = [];
    const handshake = new Handshake(new AuthStore('/nonexistent'), {
        id: DAEMON_ID,
        publicKey: key.publicKey,
        sign: (message) => signMessage(key.privateKey, message)
    });
    peers = new DirectPeers({
        iceServers: () => machineRelay.servers,
        portRange: null,
        hostAddresses: [],
        ipv6Routes: async () => null,
        createPeer: (config) => new RTCPeerConnection({ ...config, iceInterfaceAddresses: { udp4: '127.0.0.1' }, iceUseIpv6: false }),
        log: { log: (line: string) => logged.push(line), warn: () => undefined },
        authenticate: (channel, binding) =>
            authenticateChannel({ channel, binding, handshake, daemonId: DAEMON_ID, localSecret: SECRET, reachability: 'lan', timeoutMs: 5_000 }),
        open: () => undefined
    });
    client = new DirectClient({
        iceServers: clientRelay.servers,
        credential: { kind: 'secret', secret: SECRET, daemonId: DAEMON_ID },
        timeoutMs: 10_000,
        signal: (envelope) => peers.receive(envelope, (reply) => client.receiveSignal(reply))
    });
});

afterEach(() => {
    client.close();
    peers.closeAll();
    machineRelay.socket.close();
    clientRelay.socket.close();
});

test('both ends give their place back when the client closes', async () => {
    await client.open();
    client.close();
    await Promise.all([machineRelay.grants('refresh 0'), clientRelay.grants('refresh 0')]);
    expect(logged.at(-1)).toEndWith('(0 alive)');
}, 20_000);

test('both ends give their place back when the machine closes, also after the nonce went stale', async () => {
    await client.open();
    machineRelay.turn.renewNonce();
    const lost = new Promise<void>((resolve) => client.onClose(resolve));
    peers.closeAll();
    expect(logged.at(-1)).toEndWith('(0 alive)');
    await lost;
    client.close();
    await Promise.all([machineRelay.grants('refresh 0'), clientRelay.grants('refresh 0')]);
}, 20_000);

test('an attempt that never opened gives its place back', async () => {
    const offering = new RTCPeerConnection({ iceServers: [], iceUseDefaultStunServer: false });
    offering.createDataChannel('ruimte');
    await offering.setLocalDescription(await offering.createOffer());
    // The machine names its place on the relay once it holds it.
    await new Promise<void>((resolve) => {
        const reply = (envelope: SignalEnvelope): void => {
            if (JSON.stringify(envelope).includes('typ relay')) {
                resolve();
            }
        };
        peers.receive({ connectionId: 'unopened', signal: { kind: 'offer', sdp: offering.localDescription!.sdp } }, reply);
    });
    peers.receive({ connectionId: 'unopened', signal: { kind: 'close', reason: 'done' } }, () => undefined);
    await machineRelay.grants('refresh 0');
    await offering.close();
}, 20_000);
