import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { constants as zlibConstants, createDeflateRaw, inflateRawSync } from 'node:zlib';
import {
    channelBinding,
    DeflatedFrameAssembler,
    DIRECT_ABILITIES,
    DIRECT_BULK_CHANNEL_LABEL,
    DIRECT_COMPRESSION,
    DIRECT_DEFLATE_MAX_BYTES,
    DIRECT_COMPRESSION_OFFERED,
    DIRECT_EARLY_FRAME,
    DIRECT_STREAM_COMPRESSION,
    DIRECT_WINDOWS,
    encodeWindowPayload,
    encodeBytesReply,
    encodeStreamPayload,
    isDeflatedPiece,
    PROTOCOL_VERSION,
    splitBinaryFrame,
    splitDeflatedFrame,
    splitFrame,
    splitStreamFrame,
    type DirectChallengeFrame
} from '@ruimte/contracts';
import type { IceServer } from '@ruimte/pulsar';
import { FakeSocket } from '../../testing/fake-socket';
import { turnOver } from '../../testing/settle';
import { CandidateTurns } from './ice';
import type { LinkEvents } from './link-transport';
import type { Signal, SignalingEvents } from './signaling';
import { inflateFrame, REROUTE_LIMIT_MS, StreamInflater, webRtcLink, type WebRtcLinkOptions } from './webrtc-link';

const OFFER = 'v=0\r\na=fingerprint:sha-256 AA:AA\r\n';
const ANSWER = 'v=0\r\na=fingerprint:sha-256 BB:BB\r\n';
const OTHER_ROUTES = `${OFFER}a=candidate:1 1 udp 1 192.0.2.1 9 typ host\r\n`;

class FakeChannel {
    readonly sent: Array<string | Uint8Array> = [];
    readyState = 'open';
    closed = false;
    onopen: (() => void) | null = null;
    onmessage: ((message: { data: string | ArrayBuffer }) => void) | null = null;
    onclose: (() => void) | null = null;

    send(data: string | Uint8Array): void {
        this.sent.push(data);
    }

    // A browser channel reports closed once the other end answered its stream reset; `silent` is one whose answer never comes.
    silent = false;

    close(): void {
        this.closed = true;
        if (this.silent) {
            return;
        }
        this.readyState = 'closed';
        this.onclose?.();
    }

    deliver(frame: unknown): void {
        for (const piece of splitFrame(typeof frame === 'string' ? frame : JSON.stringify(frame))) {
            this.onmessage?.({ data: piece });
        }
    }

    deliverBinary(frame: Uint8Array): void {
        for (const piece of splitBinaryFrame(frame)) {
            this.onmessage?.({ data: piece.buffer });
        }
    }

    deliverDeflated(frame: string): void {
        for (const piece of splitDeflatedFrame(Bun.deflateSync(frame))) {
            this.onmessage?.({ data: piece.buffer });
        }
    }

    deliverStream(payload: Uint8Array): void {
        for (const piece of splitStreamFrame(payload)) {
            this.onmessage?.({ data: piece.buffer });
        }
    }
}

class FakePeer {
    readonly channel = new FakeChannel();
    localDescription: { sdp: string } | null = null;
    remoteDescription: { sdp: string } | null = null;
    iceGatheringState = 'complete';
    iceConnectionState = 'new';
    connectionState = 'new';
    closed = false;
    onconnectionstatechange: (() => void) | null = null;
    // What the transport stats say arrived, which a test grows to stand for packets of a frame that is not whole yet.
    bytesReceived = 0;
    // The candidate pair in use and its two candidates, for a test about the path.
    pathEntries: Array<Record<string, unknown>> = [];

    async getStats(): Promise<Map<string, Record<string, unknown>>> {
        return new Map([
            ['T01', { type: 'transport', bytesReceived: this.bytesReceived, ...(this.pathEntries.length > 0 ? { selectedCandidatePairId: 'P01' } : {}) }],
            ...this.pathEntries.map((entry): [string, Record<string, unknown>] => [String(entry.id), entry])
        ]);
    }

    readonly bulk = new FakeChannel();
    readonly labels: string[] = [];
    readonly configurations: RTCConfiguration[] = [];

    createDataChannel(label: string): FakeChannel {
        this.labels.push(label);

        return label === DIRECT_BULK_CHANNEL_LABEL ? this.bulk : this.channel;
    }

    setConfiguration(configuration: RTCConfiguration): void {
        this.configurations.push(configuration);
    }

    async createOffer(options?: RTCOfferOptions): Promise<{ type: string; sdp: string }> {
        return { type: 'offer', sdp: options?.iceRestart === true ? OTHER_ROUTES : OFFER };
    }

    async setLocalDescription(description: { sdp: string }): Promise<void> {
        this.localDescription = description;
    }

    async setRemoteDescription(description: { sdp: string }): Promise<void> {
        this.remoteDescription = description;
    }

    async addIceCandidate(): Promise<void> {}

    private readonly listeners = new EventTarget();

    addEventListener(type: string, listener: EventListener, options?: AddEventListenerOptions): void {
        this.listeners.addEventListener(type, listener, options);
    }

    removeEventListener(type: string, listener: EventListener): void {
        this.listeners.removeEventListener(type, listener);
    }

    /* A browser has a route in its local description by the time it reports it; `listed` false is one it only reports. */
    find(candidate: string, listed = true): void {
        if (listed) {
            this.localDescription!.sdp += `a=${candidate}\r\n`;
        }

        const found = { candidate: `${candidate} generation 0 ufrag abcd`, sdpMid: '0', sdpMLineIndex: 0 };
        this.listeners.dispatchEvent(Object.assign(new Event('icecandidate'), { candidate: found }));
    }

    moveIce(state: string): void {
        this.iceConnectionState = state;
        this.listeners.dispatchEvent(new Event('iceconnectionstatechange'));
    }

    finishGathering(): void {
        this.iceGatheringState = 'complete';
        this.listeners.dispatchEvent(Object.assign(new Event('icecandidate'), { candidate: null }));
        this.listeners.dispatchEvent(new Event('icegatheringstatechange'));
    }

    close(): void {
        this.closed = true;
    }

    fail(): void {
        this.connectionState = 'failed';
        this.onconnectionstatechange?.();
    }
}

// Inflating runs on the stream's own schedule, which the fake timers do not drive.
async function settled(): Promise<void> {
    for (let i = 0; i < 30; i++) {
        await new Promise((resolve) => queueMicrotask(() => resolve(undefined)));
        await turnOver();
    }
}

// Each step runs the timers due in that millisecond, then every promise they started.
async function sleep(ms: number): Promise<void> {
    for (let i = 0; i < ms; i++) {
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

function setup({ firstFrame, ...extra }: Partial<WebRtcLinkOptions> & Pick<LinkEvents, 'firstFrame'> = {}) {
    const socket = new FakeSocket();
    const peer = new FakePeer();
    const proved: Array<{ challenge: DirectChallengeFrame; binding: string }> = [];
    const tickets: Array<string | null> = [];
    const log: { opened: number; messages: Array<string | Uint8Array>; closes: Array<string | null> } = { opened: 0, messages: [], closes: [] };
    const events: LinkEvents = {
        firstFrame,
        open: () => {
            log.opened += 1;
        },
        message: (data) => log.messages.push(data),
        close: (failure) => log.closes.push(failure)
    };
    const link = webRtcLink({
        iceServers: [],
        timeoutMs: 60_000,
        createSocket: () => socket as unknown as WebSocket,
        createPeer: () => peer as unknown as RTCPeerConnection,
        prove: async (challenge, binding) => {
            proved.push({ challenge, binding });
            return { type: 'direct.secret', challenge: challenge.challenge, proof: 'proof' };
        },
        accepted: (ticket) => tickets.push(ticket),
        ...extra
    })('ws://machine/ws?token=ticket', events);
    return { socket, peer, link, proved, tickets, log };
}

const CHALLENGE: DirectChallengeFrame = {
    type: 'direct.challenge',
    protocol: PROTOCOL_VERSION,
    challenge: 'nonce',
    daemon: { id: 'daemon-a', publicKey: 'key', signature: 'signature' }
};

/* Everything up to the moment the daemon has answered the offer. */
async function negotiated(extra: Partial<WebRtcLinkOptions> & Pick<LinkEvents, 'firstFrame'> = {}) {
    const context = setup(extra);
    context.socket.onopen?.();
    await turnOver();
    const offer = JSON.parse(context.socket.sent[0]!) as {
        type: string;
        payload: { envelope: { connectionId: string; signal: { kind: string; sdp: string } } };
    };
    context.socket.event('direct.signaled', { envelope: { connectionId: offer.payload.envelope.connectionId, signal: { kind: 'answer', sdp: ANSWER } } });
    await turnOver();
    return { ...context, offer };
}

/* The rest of the handshake, for a test about what comes after it. */
async function letIn(peer: FakePeer, compression?: string[]): Promise<void> {
    peer.channel.deliver({ ...CHALLENGE, compression });
    await turnOver();
    peer.channel.deliver({ type: 'direct.accepted', ticket: null, expiresIn: null });
    await turnOver();
}

function pathThrough(localType: string): Array<Record<string, unknown>> {
    return [
        { id: 'P01', type: 'candidate-pair', localCandidateId: 'L01', remoteCandidateId: 'R01' },
        { id: 'L01', type: 'local-candidate', candidateType: localType },
        { id: 'R01', type: 'remote-candidate', candidateType: 'srflx' }
    ];
}

describe('an open link and its route', () => {
    /* An open link over signals the test answers itself, to a machine with the given abilities. */
    async function opened(abilities: readonly string[] = DIRECT_ABILITIES) {
        const routes: Array<{ events: SignalingEvents; sent: Signal[]; closed: boolean }> = [];
        const network = new EventTarget();
        const context = setup({
            network,
            pingIdleMs: 3_600_000,
            createSocket: () => {
                throw new Error('No socket should be opened');
            },
            signaling: () => (_connectionId, events) => {
                const route = { events, sent: [] as Signal[], closed: false };
                routes.push(route);
                return {
                    send: (signal) => route.sent.push(signal),
                    close: () => {
                        route.closed = true;
                    }
                };
            }
        });
        await turnOver();
        routes[0]!.events.ready();
        await settled();
        routes[0]!.events.signal({ kind: 'answer', sdp: ANSWER });
        await turnOver();
        context.peer.channel.deliver({ ...CHALLENGE, abilities });
        await turnOver();
        context.peer.channel.deliver({ type: 'direct.accepted', ticket: null, expiresIn: null });
        await turnOver();
        expect(context.log.opened).toBe(1);

        return { ...context, routes, network };
    }

    test('another network makes it offer its routes again, with new relay credentials, and nothing on it closes', async () => {
        const { peer, routes, network, log } = await opened();
        network.dispatchEvent(new Event('online'));
        expect(routes).toHaveLength(2);
        routes[1]!.events.ready([{ urls: ['turn:turn.example.com'], username: 'later', credential: 'x' }]);
        await settled();
        expect(peer.configurations[0]!.iceServers).toMatchObject([{ username: 'later' }]);
        expect(routes[1]!.sent).toEqual([{ kind: 'offer', sdp: OTHER_ROUTES }]);

        peer.moveIce('checking');
        routes[1]!.events.signal({ kind: 'answer', sdp: ANSWER });
        await turnOver();
        // ICE says it is connected whether or not the new route works; only the machine's answer proves it.
        peer.moveIce('connected');
        expect(routes[1]!.closed).toBe(false);
        expect(JSON.parse(String(peer.channel.sent.at(-1)).slice(1))).toMatchObject({ type: 'server.ping' });
        peer.channel.deliver({ id: 'route', ok: true, result: {} });
        expect(routes[1]!.closed).toBe(true);
        await sleep(REROUTE_LIMIT_MS + 10);
        expect(log.closes).toEqual([]);
        expect(log.opened).toBe(1);
    });

    test('a lost route is looked for again every second while there is no network, and the link ends when none comes', async () => {
        const { peer, routes, log } = await opened();
        peer.moveIce('disconnected');
        routes[1]!.events.fail('No network');
        expect(routes).toHaveLength(2);
        await sleep(1_000);
        expect(routes).toHaveLength(3);
        routes[2]!.events.ready();
        await sleep(REROUTE_LIMIT_MS - 1_010);
        expect(log.closes).toEqual([]);
        await sleep(20);
        expect(log.closes).toEqual(['The machine stopped answering']);
        expect(routes[2]!.sent.at(-1)).toEqual({ kind: 'close', reason: 'done' });
    });

    test('a new route nothing comes back over ends the link, whatever ICE says', async () => {
        const { peer, routes, log } = await opened();
        peer.moveIce('connected');
        peer.moveIce('disconnected');
        routes[1]!.events.ready();
        await settled();
        routes[1]!.events.signal({ kind: 'answer', sdp: ANSWER });
        await turnOver();
        peer.moveIce('connected');
        await sleep(REROUTE_LIMIT_MS + 10);
        expect(log.closes).toEqual(['The machine stopped answering']);
    });

    test('an answer from another DTLS session ends the link', async () => {
        const { peer, routes, log } = await opened();
        peer.moveIce('disconnected');
        routes[1]!.events.ready();
        await settled();
        routes[1]!.events.signal({ kind: 'answer', sdp: ANSWER.replace('BB:BB', 'CC:CC') });
        await turnOver();
        expect(log.closes).toHaveLength(1);
        expect(peer.remoteDescription?.sdp).toBe(ANSWER);
    });

    test('a machine that names no abilities gets one channel, and a failed route ends its link', async () => {
        const { peer, routes, log } = await opened([]);
        peer.moveIce('disconnected');
        expect(routes).toHaveLength(1);
        expect(peer.labels).toHaveLength(1);
        peer.fail();
        expect(log.closes).toHaveLength(1);
    });

    test('files and pictures arrive over the second channel', async () => {
        const { peer, log } = await opened();
        const frame = encodeBytesReply('1', { mime: 'text/plain', size: 3, version: 'v', offset: 0 }, new Uint8Array([1, 2, 3]));
        peer.bulk.deliverBinary(frame);
        await turnOver();
        expect(log.messages).toEqual([frame]);
    });
});

describe('webRtcLink and the relay', () => {
    test('the servers a route hands out join the own ones of this client, and the path of the open channel is reported as it changes', async () => {
        const turn = { urls: ['turn:turn.example.com:3478?transport=udp'], username: '1:c-x', credential: 'y' };
        const configurations: RTCConfiguration[] = [];
        let routeEvents: SignalingEvents | null = null;
        const sent: Array<{ kind: string }> = [];
        const peer = new FakePeer();
        const routes: boolean[] = [];
        const opened: number[] = [];
        webRtcLink({
            iceServers: [{ urls: ['stun:turn.ruimte.app:3478'] }],
            timeoutMs: 60_000,
            pingTickMs: 10,
            createPeer: (configuration) => {
                configurations.push(configuration);
                return peer as unknown as RTCPeerConnection;
            },
            signaling: () => (_connectionId, events) => {
                routeEvents = events;
                queueMicrotask(() => events.ready([turn]));
                return { send: (signal) => sent.push(signal), close: () => undefined };
            },
            prove: async (challenge) => ({ type: 'direct.secret', challenge: challenge.challenge, proof: 'proof' })
        })('wss://broker.example.com', {
            open: () => opened.push(1),
            message: () => undefined,
            close: () => undefined,
            route: (relayed) => routes.push(relayed)
        });
        await turnOver();
        expect(configurations).toEqual([{ iceServers: [{ urls: ['stun:turn.ruimte.app:3478'] }, turn] }]);
        expect(sent.map((signal) => signal.kind)).toEqual(['offer']);

        routeEvents!.signal({ kind: 'answer', sdp: ANSWER });
        await turnOver();
        await letIn(peer);
        expect(opened).toHaveLength(1);

        peer.pathEntries = pathThrough('relay');
        await sleep(10);
        expect(routes).toEqual([true]);
        // The same path again is no news.
        await sleep(10);
        expect(routes).toEqual([true]);
        peer.pathEntries = pathThrough('host');
        await sleep(10);
        expect(routes).toEqual([true, false]);
    });
});

describe('webRtcLink', () => {
    test('the offer goes out over the socket, and the channel opens only once the handshake is through', async () => {
        const { socket, peer, proved, tickets, log, offer, link } = await negotiated();
        expect(offer.type).toBe('direct.signal');
        expect(offer.payload.envelope.signal).toEqual({ kind: 'offer', sdp: OFFER });
        expect(peer.remoteDescription?.sdp).toBe(ANSWER);

        peer.channel.deliver(CHALLENGE);
        await turnOver();
        expect(proved).toEqual([{ challenge: CHALLENGE, binding: channelBinding(OFFER, ANSWER) }]);
        expect(peer.channel.sent).toEqual(splitFrame(JSON.stringify({ type: 'direct.secret', challenge: 'nonce', proof: 'proof' })));
        expect(log.opened).toBe(0);

        peer.channel.deliver({ type: 'direct.accepted', ticket: 'ticket-2', expiresIn: 1000 });
        await turnOver();
        expect(log.opened).toBe(1);
        expect(tickets).toEqual(['ticket-2']);
        // The socket was only for the signals; the channel carries on without it.
        expect(socket.closed).toBe(true);

        peer.channel.deliver('{"type":"event","event":"session.list-changed","payload":{}}');
        expect(log.messages).toEqual(['{"type":"event","event":"session.list-changed","payload":{}}']);
        const large = JSON.stringify({ id: '1', type: 'session.write', payload: { data: 'x'.repeat(40_000) } });
        link.send(large);
        expect(peer.channel.sent.slice(-3)).toEqual(splitFrame(large));
    });

    test('a binary reply arrives whole, and a text piece sent as binary still reads as text', async () => {
        const { peer, log } = await negotiated();
        await letIn(peer);
        const reply = encodeBytesReply('4', { mime: 'video/mp4', size: 200_000, version: '1-200000', offset: 0 }, new Uint8Array(150_000).fill(7));
        peer.channel.deliverBinary(reply);
        expect(log.messages).toEqual([reply]);
        peer.channel.onmessage?.({ data: new TextEncoder().encode('={"type":"event","event":"session.list-changed","payload":{}}').buffer });
        expect(log.messages.at(-1)).toBe('{"type":"event","event":"session.list-changed","payload":{}}');
    });

    test('a binary piece before the handshake ends the link', async () => {
        const { peer, log } = await negotiated();
        peer.channel.deliverBinary(new Uint8Array([1, 2, 3]));
        expect(log.closes).toHaveLength(1);
        expect(log.opened).toBe(0);
    });

    test('a daemon from before versions is refused as older, before anything is proved', async () => {
        const { peer, proved, log } = await negotiated();
        const { protocol: _protocol, ...unversioned } = CHALLENGE;
        peer.channel.deliver(unversioned);
        await turnOver();
        expect(proved).toEqual([]);
        expect(log.opened).toBe(0);
        expect(log.closes).toEqual(['This machine runs an older Ruimte. Update it there, or restart it if it is already updated.']);
    });

    test('a refusal about the version says which side is behind', async () => {
        const { peer, log } = await negotiated();
        peer.channel.deliver(CHALLENGE);
        await turnOver();
        peer.channel.deliver({ type: 'direct.refused', reason: 'different versions', protocol: PROTOCOL_VERSION + 1 });
        await turnOver();
        expect(log.closes).toEqual(['This machine runs a newer Ruimte. Update this app.']);
    });

    test('closing an open link takes the peer down only after the channel closed, or after the grace', async () => {
        for (const acknowledged of [true, false]) {
            const { peer, link, log } = await negotiated();
            await letIn(peer);
            peer.channel.silent = true;
            link.close();
            expect(log.closes).toEqual([null]);
            expect(peer.channel.closed).toBe(true);
            // The machine hears the stream reset before the peer is torn down.
            expect(peer.closed).toBe(false);
            if (acknowledged) {
                peer.channel.readyState = 'closed';
                peer.channel.onclose?.();
            } else {
                jest.advanceTimersByTime(1999);
                await turnOver();
                expect(peer.closed).toBe(false);
                jest.advanceTimersByTime(1);
                await turnOver();
            }
            expect(peer.closed).toBe(true);
            expect(log.closes).toEqual([null]);
        }
    });

    test('a machine that keeps a first frame gets it right behind the proof, and another never does', async () => {
        for (const [abilities, expected] of [
            [[DIRECT_EARLY_FRAME], ['direct.secret', 'endpoint.info']],
            [[], ['direct.secret']]
        ]) {
            const { peer } = await negotiated({ firstFrame: () => JSON.stringify({ id: 'protocol', type: 'endpoint.info', payload: {} }) });
            peer.channel.deliver({ ...CHALLENGE, abilities });
            await turnOver();
            expect(peer.channel.sent.map((frame) => JSON.parse(String(frame).slice(1)).type)).toEqual(expected!);
        }
    });

    test('nothing the client sends travels before the daemon let it in', async () => {
        const { peer, link } = await negotiated();
        link.send('{"id":"1","type":"session.list","payload":{}}');
        expect(peer.channel.sent).toEqual([]);
    });

    test('a refusal ends the link with the machine reason and never opens it', async () => {
        const { peer, log } = await negotiated();
        peer.channel.deliver(CHALLENGE);
        await turnOver();
        peer.channel.deliver({ type: 'direct.refused', reason: 'That is not the secret of this machine' });
        await turnOver();
        expect(log.opened).toBe(0);
        expect(log.closes).toEqual(['The machine refused the connection: That is not the secret of this machine']);
        expect(peer.closed).toBe(true);
    });

    test('ICE failing says there is no network path to the machine', async () => {
        const { peer, log } = await negotiated();
        peer.fail();
        expect(log.closes).toHaveLength(1);
        expect(log.closes[0]).toContain('Could not find a route to the machine');
    });

    test('a daemon that does not know the request says so, and an answer for another attempt is ignored', async () => {
        const { socket, peer, log } = setup();
        socket.onopen?.();
        await turnOver();
        socket.event('direct.signaled', { envelope: { connectionId: 'someone-else-entirely', signal: { kind: 'answer', sdp: ANSWER } } });
        expect(peer.remoteDescription).toBeNull();
        socket.onmessage?.({
            data: JSON.stringify({ id: 'direct-1', ok: false, error: { code: 'unknown-request', message: 'Unknown request type: direct.signal' } })
        });
        expect(log.closes).toEqual(['The machine did not accept the connection: Unknown request type: direct.signal']);
    });

    test('a signaling socket that closes before the channel is in is a failure; closing the link is not', async () => {
        const first = setup();
        first.socket.onclose?.();
        expect(first.log.closes).toEqual(['Could not reach the machine']);

        const second = await negotiated();
        second.link.close();
        second.link.close();
        expect(second.log.closes).toEqual([null]);
    });

    test('a machine that goes quiet after the handshake is pinged, and ends the link when nothing answers', async () => {
        const { peer, log } = await negotiated({ pingIdleMs: 10, pingTimeoutMs: 40, pingTickMs: 5 });
        await letIn(peer);
        await sleep(30);
        expect(peer.channel.sent.some((piece) => typeof piece === 'string' && piece.includes('"server.ping"'))).toBe(true);
        expect(log.closes).toEqual([]);
        await sleep(80);
        expect(log.closes).toEqual(['The machine stopped answering']);
    });

    test('a machine that keeps talking is never taken for gone', async () => {
        const { peer, log } = await negotiated({ pingIdleMs: 10, pingTimeoutMs: 20, pingTickMs: 5 });
        await letIn(peer);
        const chatter = setInterval(() => peer.channel.deliver('{"type":"event","event":"session.list-changed","payload":{}}'), 3);
        await sleep(100);
        clearInterval(chatter);
        expect(log.closes).toEqual([]);
        expect(peer.channel.sent.some((piece) => typeof piece === 'string' && piece.includes('"server.ping"'))).toBe(false);
    });

    test('a machine whose frames are stuck behind a burst is not taken for gone while its packets still arrive', async () => {
        const { peer, log } = await negotiated({ pingIdleMs: 10, pingTimeoutMs: 40, pingTickMs: 5 });
        await letIn(peer);
        // No piece arrives for three times the timeout, as on an ordered channel waiting for a retransmission.
        const packets = setInterval(() => {
            peer.bytesReceived += 1_200;
        }, 3);
        await sleep(150);
        clearInterval(packets);
        expect(log.closes).toEqual([]);
        await sleep(150);
        expect(log.closes).toEqual(['The machine stopped answering']);
    });

    test('another signaling route carries the offer and the answer, opens no socket, and is closed once the channel is in', async () => {
        const opened: string[] = [];
        const sent: unknown[] = [];
        let closed = 0;
        let deliver: ((signal: { kind: 'answer'; sdp: string }) => void) | null = null;
        const { peer, log } = setup({
            createSocket: () => {
                throw new Error('No socket should be opened');
            },
            signaling: (url) => (connectionId, events) => {
                opened.push(`${url} ${connectionId.length > 0}`);
                deliver = events.signal;
                queueMicrotask(() => events.ready());
                return {
                    send: (signal) => sent.push(signal),
                    close: () => {
                        closed += 1;
                    }
                };
            }
        });
        await turnOver();
        await turnOver();
        expect(opened).toEqual(['ws://machine/ws?token=ticket true']);
        expect(sent).toEqual([{ kind: 'offer', sdp: OFFER }]);
        deliver!({ kind: 'answer', sdp: ANSWER });
        await turnOver();
        expect(peer.remoteDescription?.sdp).toBe(ANSWER);
        await letIn(peer);
        expect(log.opened).toBe(1);
        expect(closed).toBe(1);
    });

    test('a machine that does not know the key says so through the signals, and a route that fails ends the link', async () => {
        let forgotten = 0;
        const refused = setup({
            signaling: () => (_connectionId, events) => {
                queueMicrotask(() => events.signal({ kind: 'close', reason: 'not-paired' }));
                return { send: () => undefined, close: () => undefined };
            },
            unknownKey: () => {
                forgotten += 1;
            }
        });
        await turnOver();
        expect(refused.log.closes).toEqual(['The machine does not let this device in. Someone revoked its access, or your account could not confirm it.']);
        expect(forgotten).toBe(1);

        const failed = setup({
            signaling: () => (_connectionId, events) => {
                events.fail('Could not reach the broker at broker.example.com');
                return { send: () => undefined, close: () => undefined };
            }
        });
        expect(failed.log.closes).toEqual(['Could not reach the broker at broker.example.com']);
    });
});

const HOST = 'candidate:1 1 udp 2122260223 192.0.2.10 50000 typ host';
const REFLEXIVE = 'candidate:2 1 udp 1686052607 203.0.113.5 50000 typ srflx raddr 0.0.0.0 rport 0';
const RELAY = 'candidate:3 1 udp 41885439 203.0.113.9 60000 typ relay raddr 203.0.113.5 rport 50000';

/* A link whose peer is still gathering, with what it signals and a way to answer. */
async function gathering(extra: Partial<WebRtcLinkOptions> = {}, servers?: IceServer[]) {
    const sent: Signal[] = [];
    let route: SignalingEvents | null = null;
    const peer = new FakePeer();
    peer.iceGatheringState = 'gathering';

    const context = setup({
        candidateTurns: new CandidateTurns(),
        ...extra,
        createPeer: () => peer as unknown as RTCPeerConnection,
        signaling: () => (_connectionId, events) => {
            route = events;
            queueMicrotask(() => events.ready(servers));

            return { send: (signal) => sent.push(signal), close: () => undefined };
        }
    });
    await turnOver();

    return {
        ...context,
        peer,
        sent,
        kinds: () => sent.map((signal) => signal.kind),
        candidates: () => sent.flatMap((signal) => (signal.kind === 'candidate' ? [signal.candidate.replace(' generation 0 ufrag abcd', '')] : [])),
        answer: async () => {
            route!.signal({ kind: 'answer', sdp: ANSWER });
            await turnOver();
        }
    };
}

describe('webRtcLink and routes that take their time', () => {
    test.each([
        ['30 ms when its signals reach the machine itself', undefined, 30],
        ['100 ms over the broker', [], 100]
    ])('the offer leaves with the routes it has after %s, without waiting for a server that does not answer', async (_when, servers, ms) => {
        const { peer, sent } = await gathering({}, servers);
        peer.find(HOST);
        await sleep(ms - 1);
        expect(sent).toEqual([]);
        await sleep(1);
        expect(sent).toEqual([{ kind: 'offer', sdp: `${OFFER}a=${HOST}\r\n` }]);
    });

    test('over the broker the offer leaves as soon as every kind of route is in', async () => {
        const { peer, kinds } = await gathering({}, [{ urls: ['stun:a.example.com'] }, { urls: ['turn:a.example.com'], username: 'me', credential: 'a' }]);
        peer.find(HOST);
        peer.find(REFLEXIVE);
        await turnOver();
        expect(kinds()).toEqual([]);
        peer.find(RELAY);
        await turnOver();
        expect(kinds()).toEqual(['offer']);
    });

    test('the offer leaves at once when gathering is complete', async () => {
        const { peer, kinds } = await gathering();
        peer.find(HOST);
        await sleep(40);
        peer.finishGathering();
        await turnOver();
        expect(kinds()).toEqual(['offer']);
    });

    test('an offer without a route waits for the first one, and for 5 s at most', async () => {
        const slow = await gathering();
        await sleep(1_000);
        expect(slow.sent).toEqual([]);
        slow.peer.find(REFLEXIVE);
        await turnOver();
        expect(slow.sent).toEqual([{ kind: 'offer', sdp: `${OFFER}a=${REFLEXIVE}\r\n` }]);

        const none = await gathering();
        await sleep(4_999);
        expect(none.sent).toEqual([]);
        await sleep(1);
        expect(none.sent).toEqual([{ kind: 'offer', sdp: OFFER }]);
    });

    test('a later route follows once the machine answered and ICE had a moment, each one once and none the offer had', async () => {
        const { peer, sent, kinds, answer } = await gathering();
        peer.find(HOST);
        await sleep(250);
        peer.find(HOST, false);
        peer.find(REFLEXIVE);
        await sleep(1_000);
        expect(kinds()).toEqual(['offer']);

        await answer();
        await sleep(249);
        expect(kinds()).toEqual(['offer']);
        await sleep(1);
        expect(sent.slice(1)).toEqual([{ kind: 'candidate', candidate: `${REFLEXIVE} generation 0 ufrag abcd`, sdpMid: '0', sdpMLineIndex: 0 }]);

        peer.find(REFLEXIVE, false);
        peer.find(RELAY);
        peer.finishGathering();
        await sleep(100);
        expect(sent.slice(2)).toEqual([{ kind: 'candidate', candidate: `${RELAY} generation 0 ufrag abcd`, sdpMid: '0', sdpMLineIndex: 0 }]);
    });

    test.each(['connected', 'completed'])(
        'a later route costs no signal while ICE is %s, and goes out when ICE loses that pair before the channel is open',
        async (state) => {
            const { peer, kinds, candidates, answer } = await gathering();
            peer.find(HOST);
            await sleep(250);
            peer.find(REFLEXIVE);
            await answer();
            peer.moveIce(state);
            await sleep(1_000);
            expect(kinds()).toEqual(['offer']);

            peer.moveIce('disconnected');
            expect(candidates()).toEqual([REFLEXIVE]);
        }
    );

    test('an attempt sends four later routes at most, a relay first, then reflexive and relay in turns and host last', async () => {
        const { peer, candidates, answer } = await gathering();
        const other = (candidate: string) => candidate.replace(/^candidate:/, 'candidate:1');
        peer.find(HOST);
        await sleep(250);
        peer.find(other(HOST));
        peer.find(REFLEXIVE);
        peer.find(other(REFLEXIVE));
        peer.find(RELAY);
        await answer();
        await sleep(1_000);
        expect(candidates()).toEqual([RELAY, REFLEXIVE, other(REFLEXIVE), other(HOST)]);

        peer.find(other(RELAY));
        await sleep(1_000);
        expect(candidates()).toHaveLength(4);
    });

    test('the last turn is kept for a relay until one went out or gathering is over', async () => {
        const reflexive = [1, 2, 3, 4].map((n) => REFLEXIVE.replace(/^candidate:/, `candidate:1${n}`));
        const withFour = async () => {
            const context = await gathering();
            context.peer.find(HOST);
            await sleep(250);
            reflexive.forEach((candidate) => context.peer.find(candidate));
            await context.answer();
            await sleep(1_000);
            expect(context.candidates()).toEqual(reflexive.slice(0, 3));

            return context;
        };

        const relayed = await withFour();
        relayed.peer.find(RELAY);
        expect(relayed.candidates()).toEqual([...reflexive.slice(0, 3), RELAY]);

        const without = await withFour();
        without.peer.finishGathering();
        expect(without.candidates()).toEqual(reflexive);
    });

    test.each([false, true])(
        'after three host routes the last turn goes to a relay and not to a reflexive route found before it, gathering over: %p',
        async (over) => {
            const { peer, candidates, answer } = await gathering();
            const hosts = [1, 2, 3].map((n) => HOST.replace(/^candidate:/, `candidate:1${n}`));
            peer.find(HOST);
            await sleep(250);
            hosts.forEach((candidate) => peer.find(candidate));
            await answer();
            await sleep(549);
            expect(candidates()).toEqual(hosts);

            peer.find(REFLEXIVE);
            peer.find(RELAY);

            if (over) {
                peer.finishGathering();
            }

            await sleep(1_000);
            expect(candidates()).toEqual([...hosts, RELAY]);
        }
    );

    test('after an attempt the machine answered but that never opened, the next offers wait for every route until one opens', async () => {
        const memory = { full: false };
        const attempt = async () => {
            const context = await gathering({ gathering: memory });
            context.peer.find(HOST);
            await sleep(250);

            return context;
        };

        const unanswered = await attempt();
        unanswered.peer.fail();
        const answered = await attempt();
        expect(answered.kinds()).toEqual(['offer']);
        await answered.answer();
        answered.peer.fail();

        const patient = await attempt();
        expect(patient.kinds()).toEqual([]);
        await sleep(4_749);
        expect(patient.kinds()).toEqual([]);
        await sleep(1);
        expect(patient.kinds()).toEqual(['offer']);

        const opened = await attempt();
        opened.peer.finishGathering();
        await turnOver();
        await opened.answer();
        opened.peer.channel.onopen?.();
        opened.link.close();
        expect((await attempt()).kinds()).toEqual(['offer']);
    });

    test('a refused handshake, or a failure after an offer with every route, leaves the next offer fast', async () => {
        const memory = { full: false };
        const attempt = async (complete: boolean) => {
            const context = await gathering({ gathering: memory });
            context.peer.find(HOST);

            if (complete) {
                context.peer.finishGathering();
            }

            await sleep(250);
            expect(context.kinds()).toEqual(['offer']);
            await context.answer();

            return context;
        };

        const refused = await attempt(false);
        refused.peer.channel.onopen?.();
        refused.peer.channel.deliver({ type: 'direct.refused', reason: 'revoked' });
        await turnOver();
        expect(refused.log.closes).toHaveLength(1);

        const complete = await attempt(true);
        complete.peer.fail();
        expect(complete.log.closes).toHaveLength(1);

        await attempt(false);
    });

    test('links share one line for later routes without being given one', async () => {
        const machines = [await gathering({ candidateTurns: undefined }), await gathering({ candidateTurns: undefined })];
        machines.forEach(({ peer }) => peer.find(HOST));
        await sleep(250);

        for (const { peer, answer } of machines) {
            peer.find(REFLEXIVE);
            await answer();
        }

        const counts = () => machines.map(({ candidates }) => candidates().length);
        await sleep(250);
        expect(counts()).toEqual([1, 0]);
        await sleep(100);
        expect(counts()).toEqual([1, 1]);
        // The line rests on the clock of this test, so it has to come to rest before the next one.
        await sleep(100);
    });

    test('machines opened together send their later routes one per 100 ms in turn, and an offer or a closed link waits for none of it', async () => {
        const candidateTurns = new CandidateTurns();
        const machines = [await gathering({ candidateTurns }), await gathering({ candidateTurns }), await gathering({ candidateTurns })];
        machines.forEach(({ peer }) => peer.find(HOST));
        await sleep(250);

        for (const { peer, answer } of machines) {
            peer.find(REFLEXIVE);
            peer.find(RELAY);
            await answer();
        }

        const counts = () => machines.map(({ candidates }) => candidates().length);
        await sleep(250);
        expect(counts()).toEqual([1, 0, 0]);
        await sleep(99);
        expect(counts()).toEqual([1, 0, 0]);
        await sleep(1);
        expect(counts()).toEqual([1, 1, 0]);
        await sleep(100);
        expect(counts()).toEqual([1, 1, 1]);
        // A closed link gives its turn to the next machine.
        machines[0]!.link.close();
        await sleep(100);
        expect(counts()).toEqual([1, 2, 1]);

        const late = await gathering({ candidateTurns });
        late.peer.find(HOST);
        late.peer.finishGathering();
        await turnOver();
        expect(late.kinds()).toEqual(['offer']);

        await sleep(1_000);
        expect(counts()).toEqual([1, 2, 2]);
    });

    test('a link closed before it opened withdraws its offer, and sends nothing after that', async () => {
        const early = await gathering();
        early.peer.find(HOST);
        early.link.close();
        expect(jest.getTimerCount()).toBe(0);
        await sleep(250);
        expect(early.sent).toEqual([]);

        const late = await gathering();
        late.peer.find(HOST);
        await sleep(250);
        late.peer.find(REFLEXIVE);
        await late.answer();
        late.link.close();
        expect(jest.getTimerCount()).toBe(0);
        await sleep(250);
        late.peer.find(RELAY);
        expect(late.kinds()).toEqual(['offer', 'close']);
    });
});

describe('webRtcLink and deflate', () => {
    test('a machine that offers deflate gets it chosen, and its deflated frames arrive whole and in order', async () => {
        const { peer, log } = await negotiated();
        peer.channel.deliver({ ...CHALLENGE, compression: ['zstd', DIRECT_COMPRESSION] });
        await turnOver();
        expect(JSON.parse(peer.channel.sent.join('').slice(1))).toEqual({
            type: 'direct.secret',
            challenge: 'nonce',
            proof: 'proof',
            compression: DIRECT_COMPRESSION
        });
        peer.channel.deliver({ type: 'direct.accepted', ticket: null, expiresIn: 1000 });
        await turnOver();

        const large = JSON.stringify({ id: '1', ok: true, result: { items: 'the same words again '.repeat(4_000) } });
        peer.channel.deliverDeflated(large);
        peer.channel.deliver('{"type":"event","event":"chat.status","payload":{}}');
        // The event waits for the reply before it, which is still inflating.
        expect(log.messages).toEqual([]);
        await settled();
        expect(log.messages).toEqual([large, '{"type":"event","event":"chat.status","payload":{}}']);
        peer.channel.deliver('{"type":"event","event":"session.list-changed","payload":{}}');
        expect(log.messages.at(-1)).toBe('{"type":"event","event":"session.list-changed","payload":{}}');
    });

    test('a deflated frame from a machine this client did not choose deflate with ends the link', async () => {
        const { peer, log } = await negotiated();
        peer.channel.deliver(CHALLENGE);
        await turnOver();
        expect(JSON.parse(peer.channel.sent.join('').slice(1)).compression).toBeUndefined();
        peer.channel.deliver({ type: 'direct.accepted', ticket: null, expiresIn: 1000 });
        await turnOver();
        peer.channel.deliverDeflated('{"type":"event","event":"chat.status","payload":{}}');
        expect(log.closes).toHaveLength(1);
    });

    test('a frame that inflates past the limit is refused', async () => {
        const deflated = new Uint8Array(Bun.deflateSync('x'.repeat(10_000)));
        expect(await inflateFrame(deflated)).toBe('x'.repeat(10_000));
        await expect(inflateFrame(deflated, 1_000)).rejects.toThrow('grew past the limit');
    });
});

/* The machine's end of the stream: `flush` is the raw `Z_SYNC_FLUSH` chunk of some text, `encode` the stream frame of one or more text frames. */
function createStreamEncoder(): { flush(text: string): Promise<Buffer>; encode(...frames: string[]): Promise<Uint8Array<ArrayBuffer>>; destroy(): void } {
    const stream = createDeflateRaw({ level: 6 });

    const flush = (text: string): Promise<Buffer> =>
        new Promise((resolve, reject) => {
            const chunks: Buffer[] = [];
            const onData = (chunk: Buffer): void => {
                chunks.push(chunk);
            };
            const onError = (error: Error): void => {
                stream.off('data', onData);
                stream.off('error', onError);
                reject(error);
            };
            stream.on('data', onData);
            stream.on('error', onError);
            stream.write(Buffer.from(text, 'utf8'));
            stream.flush(zlibConstants.Z_SYNC_FLUSH, () => {
                stream.off('data', onData);
                stream.off('error', onError);
                resolve(Buffer.concat(chunks));
            });
        });

    return {
        flush,
        async encode(...frames: string[]): Promise<Uint8Array<ArrayBuffer>> {
            return encodeStreamPayload(
                await flush(frames.join('')),
                frames.map((frame) => Buffer.byteLength(frame))
            );
        },
        destroy(): void {
            stream.destroy();
        }
    };
}

describe('webRtcLink and streaming bidirectional deflate', () => {
    test('prefers deflate-raw-stream when offered, inflates single and batched stream frames in order, and closes cleanly', async () => {
        const { peer, link, log } = await negotiated();
        peer.channel.deliver({ ...CHALLENGE, compression: [DIRECT_STREAM_COMPRESSION, DIRECT_COMPRESSION] });
        await turnOver();
        expect(JSON.parse((peer.channel.sent[0] as string).slice(1))).toEqual({
            type: 'direct.secret',
            challenge: 'nonce',
            proof: 'proof',
            compression: DIRECT_STREAM_COMPRESSION
        });
        peer.channel.deliver({ type: 'direct.accepted', ticket: null, expiresIn: 1000 });
        await turnOver();

        const encoder = createStreamEncoder();
        const delta1 = JSON.stringify({ type: 'event', event: 'chat.event', payload: { chatId: 'c1', seq: 1, delta: 'Hello ' } });
        const delta2 = JSON.stringify({ type: 'event', event: 'chat.event', payload: { chatId: 'c1', seq: 2, delta: 'world!' } });
        const delta3 = JSON.stringify({ type: 'event', event: 'chat.event', payload: { chatId: 'c1', seq: 3, delta: ' Ünïcode ' } });
        const delta4 = JSON.stringify({ type: 'event', event: 'chat.event', payload: { chatId: 'c1', seq: 4, delta: 'and more' } });
        const plain = '{"type":"event","event":"chat.status","payload":{}}';

        const p1 = await encoder.encode(delta1);
        const p2 = await encoder.encode(delta2);
        // What the machine deflated in one pass comes as one stream frame.
        const p3 = await encoder.encode(delta3, delta4);
        encoder.destroy();

        // The second small delta shrinks heavily thanks to the shared 32 KiB window.
        expect(p2.byteLength).toBeLessThan(p1.byteLength);

        peer.channel.deliverStream(p1);
        peer.channel.deliverStream(p2);
        peer.channel.deliverStream(p3);
        peer.channel.deliver(plain);
        await settled();

        expect(log.messages).toEqual([delta1, delta2, delta3, delta4, plain]);
        link.close();
        expect(log.closes).toEqual([null]);
    });

    test('reads each of the streams of a machine that keeps more than one against its own earlier frames', async () => {
        const { peer, link, log } = await negotiated();
        await letIn(peer, [...DIRECT_COMPRESSION_OFFERED]);
        const first = createStreamEncoder();
        const second = createStreamEncoder();
        const frames = Array.from({ length: 6 }, (_, seq) => JSON.stringify({ type: 'event', event: 'chat.event', payload: { chatId: `c${seq % 2}`, seq } }));

        for (const [i, frame] of frames.entries()) {
            peer.channel.deliverStream(encodeWindowPayload(i % 2, await (i % 2 === 0 ? first : second).encode(frame)));
        }

        first.destroy();
        second.destroy();
        await settled();

        expect(log.messages).toEqual(frames);
        link.close();
    });

    test('ends on a stream the machine cannot have', async () => {
        const { peer, log } = await negotiated();
        await letIn(peer, [...DIRECT_COMPRESSION_OFFERED]);
        peer.channel.deliverStream(Uint8Array.of(DIRECT_WINDOWS, 1, 1, 0));

        expect(log.closes).toHaveLength(1);
    });

    test('rejects stream frames when only legacy deflate-raw or no compression was negotiated', async () => {
        for (const offered of [undefined, [DIRECT_COMPRESSION]]) {
            const { peer, log } = await negotiated();
            peer.channel.deliver(offered ? { ...CHALLENGE, compression: offered } : CHALLENGE);
            await turnOver();
            peer.channel.deliver({ type: 'direct.accepted', ticket: null, expiresIn: 1000 });
            await turnOver();

            const encoder = createStreamEncoder();
            const payload = await encoder.encode('{"type":"event","event":"chat.status","payload":{}}');
            encoder.destroy();

            peer.channel.deliverStream(payload);
            expect(log.closes).toHaveLength(1);
        }
    });

    test('compresses outgoing C->S frames >= 256 bytes when smaller, leaves small and incompressible frames plain, and preserves FIFO order', async () => {
        const { peer, link } = await negotiated();
        await letIn(peer, [DIRECT_STREAM_COMPRESSION, DIRECT_COMPRESSION]);
        peer.channel.sent.length = 0;

        const compressible = JSON.stringify({ id: '1', type: 'project.save', payload: { text: 'repeated-content '.repeat(80) } });
        const small = JSON.stringify({ id: '2', type: 'server.ping', payload: {} });
        // Deterministic high-entropy mix of printable ASCII and 2-byte UTF-8 whose deflate output is >= raw UTF-8.
        let seed = 42;
        const highEntropyChars: string[] = [];

        for (let i = 0; i < 200; i++) {
            seed = (seed * 1103515245 + 12345) & 0x7fffffff;
            const pick = seed % 190;
            highEntropyChars.push(pick < 95 ? String.fromCharCode(0x20 + pick) : String.fromCodePoint(0x00a0 + (seed % 0x075f)));
        }

        const incompressible = JSON.stringify({ id: '3', d: highEntropyChars.join('') });
        const secondCompressible = JSON.stringify({ id: '4', type: 'chat.send', payload: { text: 'hello world '.repeat(40) } });

        link.send(compressible);
        link.send(small);
        link.send(incompressible);
        link.send(secondCompressible);
        await settled();

        // Reassemble every sent piece in exact wire order and verify both framing kind and content.
        const deflatedAssembler = new DeflatedFrameAssembler();
        const decoded: Array<{ kind: 'deflated' | 'plain'; frame: string }> = [];

        for (const piece of peer.channel.sent) {
            if (piece instanceof Uint8Array && isDeflatedPiece(piece)) {
                const res = deflatedAssembler.push(piece, Number.MAX_SAFE_INTEGER);

                if (res.kind === 'frame') {
                    decoded.push({ kind: 'deflated', frame: inflateRawSync(res.frame).toString('utf8') });
                }
            } else {
                decoded.push({ kind: 'plain', frame: (piece as string).slice(1) });
            }
        }

        expect(decoded).toEqual([
            { kind: 'deflated', frame: compressible },
            { kind: 'plain', frame: small },
            { kind: 'plain', frame: incompressible },
            { kind: 'deflated', frame: secondCompressible }
        ]);
        link.close();
    });

    test('a frame larger than the machine inflates goes as text', async () => {
        const { peer, link } = await negotiated();
        await letIn(peer, [DIRECT_STREAM_COMPRESSION, DIRECT_COMPRESSION]);
        peer.channel.sent.length = 0;

        link.send('x'.repeat(DIRECT_DEFLATE_MAX_BYTES + 1));
        await settled();

        expect(peer.channel.sent.length).toBeGreaterThan(1);
        expect(peer.channel.sent.every((piece) => typeof piece === 'string')).toBe(true);
        link.close();
    });

    test('never compresses outgoing C->S frames when talking to a legacy deflate-raw daemon', async () => {
        const { peer, link } = await negotiated();
        await letIn(peer, [DIRECT_COMPRESSION]);
        peer.channel.sent.length = 0;

        const large = JSON.stringify({ id: '1', type: 'project.save', payload: { text: 'repeated-content '.repeat(80) } });
        link.send(large);
        expect(peer.channel.sent).toEqual(splitFrame(large));
        link.close();
    });

    test('StreamInflater rejects oversized headers, lying lengths, chunk-boundary bombs, and corrupt streams', async () => {
        const encoder = createStreamEncoder();
        const bigFlushed = await encoder.flush('x'.repeat(200_000));
        encoder.destroy();

        // 1. A frame that declares more than a stream frame may hold (65,537 bytes) is refused before inflating
        const inf1 = new StreamInflater();
        await expect(inf1.inflate(Uint8Array.of(0x01, 0x81, 0x80, 0x04, 0x03, 0x00))).rejects.toThrow('Malformed stream frame header');
        inf1.close();

        // 2. Lying length smaller than first output chunk
        const inf2 = new StreamInflater();
        await expect(inf2.inflate(encodeStreamPayload(bigFlushed, [10]))).rejects.toThrow('grew past the frame limit');
        inf2.close();

        // 3. Lying length matching exact 64 KiB chunk boundary while more chunks remain
        const inf3 = new StreamInflater();
        await expect(inf3.inflate(encodeStreamPayload(bigFlushed, [65_536]))).rejects.toThrow('grew past the frame limit');
        inf3.close();

        // 4. Malformed header (empty / truncated varint)
        const inf4 = new StreamInflater();
        await expect(inf4.inflate(new Uint8Array())).rejects.toThrow('Malformed stream frame header');
        inf4.close();

        // 5. Corrupt deflate bytes
        const inf5 = new StreamInflater();
        await expect(inf5.inflate(encodeStreamPayload(Uint8Array.of(0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0xff, 0xff), [10]))).rejects.toThrow();
        inf5.close();
    });
});
