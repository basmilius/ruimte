import { messageOf } from '@adecore/ui';
import {
    BinaryFrameAssembler,
    BYTES_REPLY_MAX_BYTES,
    ChannelLiveness,
    channelBinding,
    decodeStreamPayload,
    decodeWindowPayload,
    DeflatedFrameAssembler,
    DIRECT_BULK,
    DIRECT_BULK_CHANNEL_LABEL,
    DIRECT_CHANNEL_LABEL,
    DIRECT_CLIENT_DEFLATE_MIN_BYTES,
    DIRECT_COMPRESSION,
    DIRECT_COMPRESSION_OFFERED,
    DIRECT_DEFLATE_MAX_BYTES,
    DIRECT_EARLY_FRAME,
    DIRECT_HANDSHAKE_FRAME_CHARS,
    DIRECT_PING_TICK_MS,
    DIRECT_RESTART,
    DIRECT_STREAM_PAYLOAD_MAX_BYTES,
    DIRECT_WINDOWS_COMPRESSION,
    directPingFrame,
    FrameAssembler,
    ICE_GATHER_TIMEOUT_MS,
    isBinaryPiece,
    isDeflatedPiece,
    isStreamPiece,
    LIVE_FRAME_MAX_BYTES,
    parseHandshakeFrame,
    protocolMismatch,
    splitDeflatedFrame,
    splitFrame,
    StreamFrameAssembler,
    type DirectChallengeFrame,
    type DirectCompression,
    type DirectProofFrame
} from '@ruimte/contracts';
import { randomToken } from '@ruimte/pulsar';
import i18next from 'i18next';
import { fireAndForget } from '@/transport-api/transport';
import { CandidateTurns, hasCandidate, hasEveryRoute, LateCandidates, mergeIceServers, relayedFromStats } from './ice';
import { concatBytes, inflateRaw } from './inflate';
import type { Link, LinkOpener } from './link-transport';
import { protocolRefusal } from './protocol';
import { socketSignaling, type Signal, type Signaling, type SignalingEvents, type SignalingOpener } from './signaling';

// Offer to handshake; ICE with a STUN server that answers slowly still fits, a path that does not exist does not.
const CONNECT_TIMEOUT_MS = 20_000;

/*
 * How long the offer waits for more routes once it has one, so a TURN server that never answers does not hold it up.
 * Signals that reach the machine itself mean its own addresses are most likely all a route needs, and those are there at once.
 */
const BROKER_GATHER_MS = 100;
const NEAR_GATHER_MS = 30;

// How long ICE gets with the routes in the offer and the answer before later ones cost a signal each.
const LATE_CANDIDATE_DELAY_MS = 250;

// The same ceiling the daemon holds a channel to once it is in.
const FRAME_CHARS = 16 * 1024 * 1024;

// A binary frame is a `bytes.read` reply or a live frame, and only ever one this client asked for.
const BINARY_FRAME_BYTES = Math.max(BYTES_REPLY_MAX_BYTES, LIVE_FRAME_MAX_BYTES);

// A deflated frame inflates to at most a frame's characters at four bytes each; anything larger is not one of ours.
const INFLATED_FRAME_BYTES = FRAME_CHARS * 4;

// How long a close waits for the channel to report closed before the peer goes anyway.
const CLOSE_GRACE_MS = 2_000;

/*
 * How long an open link that lost its route looks for another one. Nothing gets through meanwhile and a new
 * connection opens within a second or two, so a search that takes longer only keeps a person waiting.
 */
export const REROUTE_LIMIT_MS = 6_000;

// Between two tries to reach the machine's signaling, which fails at once while there is no network at all.
const REROUTE_RETRY_MS = 1_000;

/*
 * Between two questions over a new route. ICE keeps saying it is connected through a restart, also when no new route
 * works, so only an answer from the machine counts.
 */
const REROUTE_ASK_MS = 500;

const windowTurns = new CandidateTurns();

export interface WebRtcLinkOptions {
    /* This client's own servers; the signaling route may add its own for the attempt (TURN from the broker). */
    iceServers: RTCIceServer[];
    /* The answer to the daemon's challenge; throws when the daemon did not prove itself. */
    prove(challenge: DirectChallengeFrame, binding: string): Promise<DirectProofFrame>;
    /* The daemon let this client in; the ticket is for the HTTP routes an `<img>` still fetches. */
    accepted?(ticket: string | null): void;
    /* The machine does not know this client's key (`not-paired`): it left its account, lost its home, or this client has a new key. */
    unknownKey?(): void;
    /* How this attempt's signals travel, given the address the transport resolved; a socket to the machine unless said otherwise. */
    signaling?(url: string): SignalingOpener;
    createPeer?(configuration: RTCConfiguration): RTCPeerConnection;
    createSocket?(url: string): WebSocket;
    /*
     * Whether the offer waits for every route, kept by whoever opens one attempt after another. True from an
     * attempt that was answered on an offer without every route and got no channel, since a late route may have
     * got lost, until a channel opens.
     */
    gathering?: { full: boolean };
    /* The line late candidates wait in; the one of this window unless a test brings its own. */
    candidateTurns?: CandidateTurns;
    /* Where `online` is heard, which a computer that joined another network says before ICE notices; the window unless a test brings its own. */
    network?: EventTarget;
    timeoutMs?: number;
    pingIdleMs?: number;
    pingTimeoutMs?: number;
    pingTickMs?: number;
}

/* Why the machine hung up. A reason this version has no words for still says the connection went. */
function closeReason(reason: string): string {
    return i18next.t(`machines:direct.closed.${reason}`, { defaultValue: i18next.t('machines:direct.closed.other') });
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export async function inflateFrame(deflated: Uint8Array<ArrayBuffer>, maxBytes: number = INFLATED_FRAME_BYTES): Promise<string> {
    const frame = new TextDecoder().decode(await inflateRaw(deflated, maxBytes));

    if (frame.length > FRAME_CHARS) {
        throw new Error('A deflated frame grew past the frame limit');
    }

    return frame;
}

async function deflateFrame(utf8: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
    const reader = new Blob([utf8]).stream().pipeThrough(new CompressionStream('deflate-raw')).getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;

    for (let read = await reader.read(); !read.done; read = await reader.read()) {
        length += read.value.byteLength;
        chunks.push(read.value);
    }

    return concatBytes(chunks, length);
}

/*
 * The reading end of one deflate stream of the machine, one `DecompressionStream('deflate-raw')` for the life
 * of the link, since the frames of a terminal or a chat are deflated against the ones before them. A
 * stream frame holds one or more text frames and declares their lengths, at most `DIRECT_STREAM_MAX_BYTES`
 * together; one that inflates to anything else ends the stream.
 */
export class StreamInflater {
    private readonly stream = new DecompressionStream('deflate-raw');
    private readonly writer = this.stream.writable.getWriter();
    private readonly reader = this.stream.readable.getReader();
    private readonly decoder = new TextDecoder();
    private pendingRead: ReturnType<ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>['read']> | null = null;
    private queue: Promise<void> = Promise.resolve();
    private closed = false;

    inflate(payload: Uint8Array<ArrayBuffer>): Promise<string[]> {
        const run = this.queue.then(() => this.inflateOne(payload));

        this.queue = run.then(
            () => undefined,
            () => undefined
        );

        return run;
    }

    close(): void {
        if (this.closed) {
            return;
        }

        this.closed = true;
        // Both reject with the error that ended the stream, which `inflate` already threw.
        void this.reader.cancel().catch(() => undefined);
        void this.writer.abort().catch(() => undefined);
    }

    private ensureRead(): ReturnType<ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>['read']> {
        if (this.pendingRead === null) {
            const read = this.reader.read();
            void read.catch(() => undefined);
            this.pendingRead = read;
        }

        return this.pendingRead;
    }

    private readChunk(): ReturnType<ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>['read']> {
        const current = this.ensureRead();

        return current.then((result) => {
            this.pendingRead = null;

            return result;
        });
    }

    private async inflateOne(payload: Uint8Array<ArrayBuffer>): Promise<string[]> {
        if (this.closed) {
            throw new Error('The stream inflater is closed');
        }

        const unpacked = decodeStreamPayload(payload);

        if (unpacked === null) {
            this.close();
            throw new Error('Malformed stream frame header');
        }

        const { frameBytes, rawBytes, deflated } = unpacked;
        const writePromise = this.writer.write(deflated);
        void writePromise.catch(() => undefined);

        const chunks: Uint8Array[] = [];
        let got = 0;

        try {
            while (got < rawBytes) {
                const read = await this.readChunk();

                if (read.done) {
                    throw new Error('The deflate stream ended unexpectedly');
                }

                got += read.value.byteLength;

                if (got > rawBytes) {
                    throw new Error('A deflated frame grew past the frame limit');
                }

                chunks.push(read.value);
            }

            const trailing = this.ensureRead();
            const settled = await Promise.race([
                trailing.then(
                    () => 'extra' as const,
                    () => 'extra' as const
                ),
                writePromise.then(() => 'written' as const)
            ]);

            if (settled !== 'written') {
                throw new Error('A deflated frame grew past the frame limit');
            }
        } catch (error) {
            this.close();
            throw error;
        }

        const combined = chunks.length === 1 ? chunks[0]! : concatBytes(chunks, got);
        let offset = 0;

        return frameBytes.map((bytes) => this.decoder.decode(combined.subarray(offset, (offset += bytes))));
    }
}

/*
 * Authenticates the DataChannel against its DTLS fingerprints, and only then closes signaling and reports
 * the link open. A direct failure stays visible instead of falling back silently.
 */
export function webRtcLink(options: WebRtcLinkOptions): LinkOpener {
    const gathering = options.gathering ?? { full: false };

    return (url, events): Link => {
        const connectionId = randomToken(16);
        const assembler = new FrameAssembler();
        const binaryAssembler = new BinaryFrameAssembler();
        const deflatedAssembler = new DeflatedFrameAssembler();
        const streamAssembler = new StreamFrameAssembler();
        // One per stream of the machine; a machine from before `DIRECT_WINDOWS_COMPRESSION` has one.
        const streamInflaters = new Map<number, StreamInflater>();
        let ended = false;
        let authenticated = false;
        let compression: DirectCompression | null = null;
        // Frames that wait for a deflated one before them to inflate, so every frame arrives in the order it was sent.
        let backlog = 0;
        let delivered: Promise<void> = Promise.resolve();
        // Outgoing frames waiting behind an async C->S deflate so sends stay strictly FIFO.
        let sendBacklog = 0;
        let sent: Promise<void> = Promise.resolve();
        let offerSdp: string | null = null;
        let offerPartial = false;
        let channelOpened = false;
        let binding: string | null = null;
        let peer: RTCPeerConnection | null = null;
        const closing = new AbortController();
        let lateCandidates = new LateCandidates();
        let lateTimer: ReturnType<typeof setTimeout> | null = null;
        // True once later routes may go out: the machine knows the attempt, and ICE had its moment without them.
        let lateAllowed = false;
        let channel: RTCDataChannel | null = null;
        let bulk: RTCDataChannel | null = null;
        let signaling: Signaling | null = null;
        let liveness: ChannelLiveness | null = null;
        let livenessTimer: ReturnType<typeof setInterval> | null = null;
        let abilities: readonly string[] = [];
        // An open link that looks for another route, with the offer the machine has not answered yet.
        let reroute: { offerSdp: string | null; answered: boolean; limit: ReturnType<typeof setTimeout>; next: ReturnType<typeof setTimeout> | null } | null =
            null;

        const closeSignaling = (): void => {
            signaling?.close();
            signaling = null;
        };

        const sendLateCandidate = (): boolean => {
            if (signaling === null || peer?.iceConnectionState === 'connected' || peer?.iceConnectionState === 'completed') {
                return false;
            }

            const late = lateCandidates.next(peer?.iceGatheringState !== 'complete');

            if (late === null) {
                return false;
            }

            signaling.send({ kind: 'candidate', candidate: late.candidate, sdpMid: late.sdpMid, sdpMLineIndex: late.sdpMLineIndex });

            return true;
        };

        const askForTurn = (): void => {
            if (lateAllowed) {
                (options.candidateTurns ?? windowTurns).ask(sendLateCandidate);
            }
        };

        const end = (failure: string | null, absent = false): void => {
            if (ended) {
                return;
            }
            ended = true;
            if (failure !== null && binding !== null && offerPartial && !channelOpened) {
                gathering.full = true;
            }
            closing.abort();
            if (lateTimer !== null) {
                clearTimeout(lateTimer);
            }
            for (const inflater of streamInflaters.values()) {
                inflater.close();
            }
            streamInflaters.clear();
            clearTimeout(timer);
            if (livenessTimer !== null) {
                clearInterval(livenessTimer);
            }
            const lostRoute = reroute !== null;
            stopReroute();
            if (offerSdp !== null && (!authenticated || lostRoute)) {
                // The machine holds an attempt it hears nothing more of for half a minute, with its place on the relay.
                signaling?.send({ kind: 'close', reason: 'done' });
            }

            closeSignaling();
            const closingPeer = peer;
            if (closingPeer) {
                closingPeer.onconnectionstatechange = null;
            }
            if (bulk) {
                bulk.onmessage = null;
            }
            const releasePeer = (): void => closingPeer?.close();
            if (channel && channel.readyState === 'open') {
                // The channel's stream reset is how the machine hears the close at once; a peer taken down first can cut it off, which leaves the machine waiting on ICE consent.
                const grace = setTimeout(releasePeer, CLOSE_GRACE_MS);
                channel.onmessage = null;
                channel.onclose = () => {
                    clearTimeout(grace);
                    releasePeer();
                };
                channel.close();
            } else {
                if (channel) {
                    channel.onclose = null;
                    channel.onmessage = null;
                    channel.close();
                }
                releasePeer();
            }
            events.close(failure, undefined, absent);
        };

        const stopReroute = (): void => {
            if (reroute === null) {
                return;
            }

            clearTimeout(reroute.limit);

            if (reroute.next !== null) {
                clearTimeout(reroute.next);
            }

            reroute = null;
        };

        const settleReroute = (): void => {
            if (ended || reroute === null) {
                return;
            }

            stopReroute();
            // What went unanswered was asked over the old route.
            liveness?.heard();
            closeSignaling();
        };

        /* Offers the machine every route this client has now, for the same DTLS session, so what is open stays open. */
        const offerRoutes = async (created: RTCPeerConnection, routeServers: RTCIceServer[] | undefined): Promise<void> => {
            const running = reroute;

            if (running === null) {
                return;
            }

            const iceServers = mergeIceServers(options.iceServers, routeServers ?? []);
            created.setConfiguration({ iceServers });
            lateCandidates = new LateCandidates();
            lateAllowed = false;
            await created.setLocalDescription(await created.createOffer({ iceRestart: true }));
            await gatheredForOffer(created, iceServers, gatherMs(routeServers), closing.signal);
            const sdp = created.localDescription?.sdp;

            if (ended || reroute !== running || sdp === undefined) {
                return;
            }

            running.offerSdp = sdp;
            lateCandidates.offered(sdp);
            signaling?.send({ kind: 'offer', sdp });
        };

        const signalReroute = (): void => {
            const created = peer;

            if (ended || reroute === null || created === null) {
                return;
            }

            const again = (): void => {
                if (ended || reroute === null) {
                    return;
                }

                closeSignaling();
                reroute.next = setTimeout(signalReroute, REROUTE_RETRY_MS);
            };
            let failed = false;
            const opened = openSignaling({
                ready: (routeServers) => void offerRoutes(created, routeServers).catch(again),
                signal: onSignal,
                fail: (reason, absent) => {
                    failed = true;

                    if (absent === true) {
                        end(reason, true);
                    } else {
                        again();
                    }
                }
            });

            if (failed || ended) {
                opened.close();
            } else {
                signaling = opened;
            }
        };

        /* Looks for another route under an open link; false for one that cannot, which then ends as it always did. */
        const findAnotherRoute = (): boolean => {
            // A socket to the machine itself signs in once per address, and a route to this machine does not move.
            if (ended || !authenticated || options.signaling === undefined || !abilities.includes(DIRECT_RESTART)) {
                return false;
            }

            if (reroute === null) {
                reroute = { offerSdp: null, answered: false, limit: setTimeout(() => end(i18next.t('machines:direct.dead')), REROUTE_LIMIT_MS), next: null };
                signalReroute();
            }

            return true;
        };

        const onIceState = (): void => {
            if (peer?.iceConnectionState === 'disconnected') {
                findAnotherRoute();
            }
        };

        /* Asks until something comes back, which `onPiece` takes as the proof that the new route works. */
        const tryRoute = (running: NonNullable<typeof reroute>): void => {
            if (ended || reroute !== running) {
                return;
            }

            sendFrame(directPingFrame('route'));
            running.next = setTimeout(() => tryRoute(running), REROUTE_ASK_MS);
        };

        /* The machine's answer to a new set of routes. It has to come from the session that proved itself when the link opened. */
        const applyRoutes = async (created: RTCPeerConnection, running: NonNullable<typeof reroute>, sdp: string): Promise<void> => {
            if (running.offerSdp === null || channelBinding(running.offerSdp, sdp) !== binding) {
                end(i18next.t('machines:direct.dead'));

                return;
            }

            running.offerSdp = null;
            await created.setRemoteDescription({ type: 'answer', sdp });

            if (ended || reroute !== running) {
                return;
            }

            running.answered = true;
            lateAllowed = true;
            askForTurn();
            tryRoute(running);
        };

        const timeoutMs = options.timeoutMs ?? CONNECT_TIMEOUT_MS;
        const timer = setTimeout(() => end(i18next.t('machines:direct.timedOut', { seconds: Math.round(timeoutMs / 1000) })), timeoutMs);

        const sendNow = (data: string, deflated: Uint8Array<ArrayBuffer> | null): void => {
            if (ended || !channel || channel.readyState !== 'open') {
                return;
            }

            try {
                if (deflated !== null) {
                    for (const piece of splitDeflatedFrame(deflated)) {
                        channel.send(piece);
                    }
                } else {
                    for (const piece of splitFrame(data)) {
                        channel.send(piece);
                    }
                }
            } catch (e) {
                end(i18next.t('machines:direct.frameRefused', { reason: messageOf(e) }));
            }
        };

        const sendFrame = (data: string): void => {
            if (ended || !channel || channel.readyState !== 'open') {
                return;
            }

            const shouldCheckCompress =
                authenticated &&
                compression !== null &&
                compression !== DIRECT_COMPRESSION &&
                typeof CompressionStream === 'function' &&
                data.length * 3 >= DIRECT_CLIENT_DEFLATE_MIN_BYTES;

            const utf8 = shouldCheckCompress ? textEncoder.encode(data) : null;

            // The machine inflates no frame past the upper bound, so a larger one goes as it is.
            if (utf8 === null || utf8.byteLength < DIRECT_CLIENT_DEFLATE_MIN_BYTES || utf8.byteLength > DIRECT_DEFLATE_MAX_BYTES) {
                if (sendBacklog === 0) {
                    sendNow(data, null);

                    return;
                }

                sendBacklog += 1;
                sent = sent.then(() => {
                    try {
                        sendNow(data, null);
                    } finally {
                        sendBacklog -= 1;
                    }
                });

                return;
            }

            const compressed = deflateFrame(utf8).catch(() => null);
            sendBacklog += 1;
            sent = sent.then(async () => {
                try {
                    const deflated = await compressed;
                    const chosen = deflated !== null && deflated.byteLength < utf8.byteLength ? deflated : null;
                    sendNow(data, chosen);
                } finally {
                    sendBacklog -= 1;
                }
            });
        };

        const onSignal = (incoming: Signal): void => {
            if (ended) {
                return;
            }
            if (incoming.kind === 'answer' && peer && reroute !== null) {
                if (reroute.offerSdp !== null) {
                    void applyRoutes(peer, reroute, incoming.sdp).catch((e) => end(i18next.t('machines:direct.answerNotApplied', { reason: messageOf(e) })));
                }
                return;
            }
            if (incoming.kind === 'answer' && peer && offerSdp !== null && binding === null) {
                binding = channelBinding(offerSdp, incoming.sdp);
                void peer
                    .setRemoteDescription({ type: 'answer', sdp: incoming.sdp })
                    .then(() => {
                        if (!ended) {
                            lateTimer = setTimeout(() => {
                                lateAllowed = true;
                                askForTurn();
                            }, LATE_CANDIDATE_DELAY_MS);
                        }
                    })
                    .catch((e) => end(i18next.t('machines:direct.answerNotApplied', { reason: messageOf(e) })));
                return;
            }
            if (incoming.kind === 'candidate' && peer && incoming.candidate !== '') {
                void fireAndForget(
                    'peer.addIceCandidate',
                    peer.addIceCandidate({ candidate: incoming.candidate, sdpMid: incoming.sdpMid, sdpMLineIndex: incoming.sdpMLineIndex })
                );
                return;
            }
            if (incoming.kind === 'close') {
                if (incoming.reason === 'not-paired') {
                    options.unknownKey?.();
                }
                end(closeReason(incoming.reason));
            }
        };

        const onHandshakeFrame = async (raw: string): Promise<void> => {
            const frame = parseHandshakeFrame(JSON.parse(raw));
            if (frame === null) {
                throw new Error(i18next.t('machines:direct.badHandshake'));
            }
            if (frame.type === 'direct.challenge') {
                if (binding === null) {
                    throw new Error(i18next.t('machines:direct.channelEarly'));
                }
                // Checked before anything is proved, since a machine on another wire could not read what follows anyway.
                const mismatch = protocolMismatch(frame.protocol);
                if (mismatch !== null) {
                    end(protocolRefusal(mismatch));
                    return;
                }
                const proof = await options.prove(frame, binding);
                const canDecompress = typeof DecompressionStream === 'function';
                compression = canDecompress ? (DIRECT_COMPRESSION_OFFERED.find((known) => frame.compression?.includes(known)) ?? null) : null;

                abilities = frame.abilities ?? [];

                if (abilities.includes(DIRECT_BULK)) {
                    openBulk();
                }

                sendFrame(JSON.stringify(compression !== null ? { ...proof, compression } : proof));

                if (abilities.includes(DIRECT_EARLY_FRAME)) {
                    const first = events.firstFrame?.() ?? null;

                    if (first !== null) {
                        sendFrame(first);
                    }
                }

                return;
            }
            if (frame.type === 'direct.refused') {
                const mismatch = frame.protocol === undefined ? null : protocolMismatch(frame.protocol);
                end(mismatch !== null ? protocolRefusal(mismatch) : i18next.t('machines:direct.refusedVerdict', { reason: frame.reason }));
                return;
            }
            authenticated = true;
            clearTimeout(timer);
            let received: number | null = null;
            let relayed: boolean | null = null;
            let sampling = false;
            liveness = new ChannelLiveness({
                ping: (id) => sendFrame(directPingFrame(id)),
                dead: () => end(i18next.t('machines:direct.dead')),
                received: () => received,
                idleMs: options.pingIdleMs,
                timeoutMs: options.pingTimeoutMs
            });
            const measured = peer;
            livenessTimer = setInterval(() => {
                if (reroute !== null) {
                    return;
                }
                // A stats call that never settles must not stop the check, so it goes on with the count it has.
                if (sampling || !measured) {
                    liveness?.tick();
                    return;
                }
                sampling = true;
                void statsOf(measured).then((stats) => {
                    sampling = false;
                    if (stats.bytes !== null) {
                        received = stats.bytes;
                    }
                    if (ended) {
                        return;
                    }
                    // ICE may settle on a direct pair after it first sent over the relay, so the path is read every tick.
                    if (stats.relayed !== null && stats.relayed !== relayed) {
                        relayed = stats.relayed;
                        events.route?.(relayed);
                    }
                    liveness?.tick();
                });
            }, options.pingTickMs ?? DIRECT_PING_TICK_MS);
            options.accepted?.(frame.ticket);
            // The channel stands on its own from here; the route the signals took was only ever for them.
            closeSignaling();
            events.open();
        };

        const deliver = (frame: string | Uint8Array | (() => Promise<string | string[]>)): void => {
            if (backlog === 0 && typeof frame !== 'function') {
                events.message(frame);
                return;
            }
            backlog += 1;
            delivered = delivered.then(async () => {
                try {
                    // Inflated only in its turn, so a failure always has this to catch it.
                    const ready = typeof frame === 'function' ? await frame() : frame;
                    // A stream frame brings every text frame the machine deflated in one pass.
                    for (const message of Array.isArray(ready) ? ready : [ready]) {
                        if (ended) {
                            return;
                        }
                        events.message(message);
                    }
                } catch {
                    end(i18next.t('machines:direct.badFrame'));
                } finally {
                    backlog -= 1;
                }
            });
        };

        /* The machine sends its files and pictures over this one, beside the text. */
        const openBulk = (): void => {
            if (ended || peer === null || bulk !== null) {
                return;
            }

            const opened = peer.createDataChannel(DIRECT_BULK_CHANNEL_LABEL, { ordered: true });
            bulk = opened;
            opened.binaryType = 'arraybuffer';
            opened.onmessage = (message) => onPiece(message.data);
        };

        // Only what a request asked for in binary comes this way, so nothing reads one before the handshake.
        const onBinaryPiece = (piece: Uint8Array): void => {
            const result = authenticated ? binaryAssembler.push(piece, BINARY_FRAME_BYTES) : ({ kind: 'invalid' } as const);
            if (result.kind === 'invalid') {
                end(i18next.t('machines:direct.badFrame'));
                return;
            }
            if (result.kind === 'frame') {
                deliver(result.frame);
            }
        };

        // Only a machine this client chose deflate with sends these, and only once it let the client in.
        const onDeflatedPiece = (piece: Uint8Array): void => {
            const result = authenticated && compression !== null ? deflatedAssembler.push(piece, INFLATED_FRAME_BYTES) : ({ kind: 'invalid' } as const);
            if (result.kind === 'invalid') {
                end(i18next.t('machines:direct.badFrame'));
                return;
            }
            if (result.kind === 'frame') {
                deliver(() => inflateFrame(result.frame));
            }
        };

        // Only a machine this client chose a stream mode with sends these, and only once it let the client in.
        const onStreamPiece = (piece: Uint8Array): void => {
            const result =
                authenticated && compression !== null && compression !== DIRECT_COMPRESSION
                    ? streamAssembler.push(piece, DIRECT_STREAM_PAYLOAD_MAX_BYTES)
                    : ({ kind: 'invalid' } as const);
            if (result.kind === 'invalid') {
                end(i18next.t('machines:direct.badFrame'));
                return;
            }
            if (result.kind !== 'frame') {
                return;
            }
            const named = compression === DIRECT_WINDOWS_COMPRESSION ? decodeWindowPayload(result.frame) : { window: 0, payload: result.frame };
            if (named === null) {
                end(i18next.t('machines:direct.badFrame'));
                return;
            }
            const inflater = streamInflaters.get(named.window) ?? new StreamInflater();
            streamInflaters.set(named.window, inflater);
            deliver(() => inflater.inflate(named.payload));
        };

        const onPiece = (data: unknown): void => {
            if (ended) {
                return;
            }
            // Every piece is a sign of life, so a connection busy with a large frame is never pinged.
            liveness?.heard();

            // The machine let go of the old route before it answered, so this came over the new one.
            if (reroute?.answered === true) {
                settleReroute();
            }

            if (data instanceof ArrayBuffer) {
                const bytes = new Uint8Array(data);
                if (isBinaryPiece(bytes)) {
                    onBinaryPiece(bytes);
                    return;
                }
                if (isDeflatedPiece(bytes)) {
                    onDeflatedPiece(bytes);
                    return;
                }
                if (isStreamPiece(bytes)) {
                    onStreamPiece(bytes);
                    return;
                }
            }
            const piece = typeof data === 'string' ? data : textDecoder.decode(data as ArrayBuffer);
            const result = assembler.push(piece, authenticated ? FRAME_CHARS : DIRECT_HANDSHAKE_FRAME_CHARS);
            if (result.kind === 'invalid') {
                end(i18next.t('machines:direct.badFrame'));
                return;
            }
            if (result.kind === 'partial') {
                return;
            }
            if (authenticated) {
                deliver(result.frame);
                return;
            }
            void onHandshakeFrame(result.frame).catch((e) => end(messageOf(e)));
        };

        const negotiate = async (routeServers: RTCIceServer[] | undefined): Promise<void> => {
            const iceServers = mergeIceServers(options.iceServers, routeServers ?? []);
            const created = (options.createPeer ?? ((configuration) => new RTCPeerConnection(configuration)))({ iceServers });
            peer = created;
            channel = created.createDataChannel(DIRECT_CHANNEL_LABEL, { ordered: true });
            channel.binaryType = 'arraybuffer';
            channel.onopen = () => {
                channelOpened = true;
                gathering.full = false;
            };
            channel.onmessage = (message) => onPiece(message.data);
            channel.onclose = () => end(i18next.t(authenticated ? 'machines:direct.channelClosed' : 'machines:direct.channelClosedEarly'));
            created.onconnectionstatechange = () => {
                if (created.connectionState === 'failed' && !findAnotherRoute()) {
                    end(
                        routeServers?.some((server) => (Array.isArray(server.urls) ? server.urls : [server.urls]).some((url) => /^turns?:/.test(url)))
                            ? i18next.t('machines:direct.noPathWithRelay')
                            : i18next.t('machines:direct.noPath')
                    );
                }
            };
            created.addEventListener(
                'icecandidate',
                ({ candidate }) => {
                    // The browser marks the end of gathering with an empty candidate, which the machine has no use for.
                    if (candidate !== null && candidate.candidate !== '') {
                        lateCandidates.found(candidate);
                        askForTurn();
                    }
                },
                { signal: closing.signal }
            );
            // ICE may lose the pair it had before the channel is open, and then the routes held back count again.
            created.addEventListener('iceconnectionstatechange', askForTurn, { signal: closing.signal });
            created.addEventListener('iceconnectionstatechange', onIceState, { signal: closing.signal });
            (options.network ?? globalThis).addEventListener?.('online', findAnotherRoute, { signal: closing.signal });
            created.addEventListener('icegatheringstatechange', askForTurn, { signal: closing.signal });
            await created.setLocalDescription(await created.createOffer());
            await gatheredForOffer(created, iceServers, gathering.full ? null : gatherMs(routeServers), closing.signal);
            if (ended) {
                return;
            }
            offerSdp = created.localDescription?.sdp ?? null;
            if (offerSdp === null) {
                throw new Error(i18next.t('machines:direct.noOffer'));
            }
            offerPartial = created.iceGatheringState !== 'complete';
            lateCandidates.offered(offerSdp);
            signaling?.send({ kind: 'offer', sdp: offerSdp });
        };

        const openSignaling = (signals: SignalingEvents): Signaling =>
            (options.signaling?.(url) ?? socketSignaling(url, options.createSocket))(connectionId, signals);
        const opened = openSignaling({
            ready: (routeServers) => {
                if (!ended) {
                    void negotiate(routeServers).catch((e) => end(i18next.t('machines:direct.setupFailed', { reason: messageOf(e) })));
                }
            },
            signal: onSignal,
            fail: (reason, absent) => end(reason, absent)
        });
        // A route that failed while it was being opened already ended the link, and is nothing to hold on to.
        if (ended) {
            opened.close();
        } else {
            signaling = opened;
        }

        return {
            send: (data) => {
                if (authenticated) {
                    sendFrame(data);
                }
            },
            close: () => end(null)
        };
    };
}

/*
 * From one stats report: the bytes the DTLS transport under the channel received, the packets of a
 * message that is not whole yet included, and whether the pair in use is relayed; null where the
 * browser does not say.
 */
async function statsOf(peer: RTCPeerConnection): Promise<{ bytes: number | null; relayed: boolean | null }> {
    try {
        const report = await peer.getStats();
        let total: number | null = null;
        for (const entry of report.values() as IterableIterator<{ type?: string; bytesReceived?: unknown }>) {
            if (entry.type === 'transport' && typeof entry.bytesReceived === 'number') {
                total = (total ?? 0) + entry.bytesReceived;
            }
        }
        return { bytes: total, relayed: relayedFromStats(report) };
    } catch {
        return { bytes: null, relayed: null };
    }
}

function gatherMs(routeServers: RTCIceServer[] | undefined): number {
    return routeServers === undefined ? NEAR_GATHER_MS : BROKER_GATHER_MS;
}

/*
 * Waits until the offer has routes worth sending: ICE is done, every kind of route is in, or `initialMs` passed
 * and there is at least one. What is found after it follows as `LateCandidates`. Without an `initialMs` only
 * ICE itself says when it is done. `closing` ends the wait early.
 */
function gatheredForOffer(peer: RTCPeerConnection, servers: readonly RTCIceServer[], initialMs: number | null, closing: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
        if (closing.aborted || peer.iceGatheringState === 'complete') {
            resolve();
            return;
        }

        let initialElapsed = false;

        const done = (): void => {
            clearTimeout(initialTimer);
            clearTimeout(timer);
            peer.removeEventListener('icegatheringstatechange', check);
            peer.removeEventListener('icecandidate', check);
            closing.removeEventListener('abort', done);
            resolve();
        };

        const check = (): void => {
            const sdp = peer.localDescription?.sdp;

            if (peer.iceGatheringState === 'complete' || (initialElapsed && hasCandidate(sdp)) || (initialMs !== null && hasEveryRoute(sdp, servers))) {
                done();
            }
        };

        const initialTimer = setTimeout(() => {
            initialElapsed = true;
            check();
        }, initialMs ?? ICE_GATHER_TIMEOUT_MS);
        const timer = setTimeout(done, ICE_GATHER_TIMEOUT_MS);
        peer.addEventListener('icegatheringstatechange', check);
        peer.addEventListener('icecandidate', check);
        closing.addEventListener('abort', done);
    });
}
