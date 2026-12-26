import { messageOf } from '@adecore/ui';
import {
    BinaryFrameAssembler,
    BYTES_REPLY_MAX_BYTES,
    ChannelLiveness,
    channelBinding,
    decodeStreamPayload,
    DeflatedFrameAssembler,
    DIRECT_CHANNEL_LABEL,
    DIRECT_CLIENT_DEFLATE_MIN_BYTES,
    DIRECT_COMPRESSION,
    DIRECT_DEFLATE_MAX_BYTES,
    DIRECT_PING_TICK_MS,
    DIRECT_STREAM_COMPRESSION,
    DIRECT_STREAM_PAYLOAD_MAX_BYTES,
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
import { CandidateTurns, hasCandidate, LateCandidates, mergeIceServers, relayedFromStats } from './ice';
import { inflateRaw } from './inflate';
import type { Link, LinkOpener } from './link-transport';
import { protocolRefusal } from './protocol';
import { socketSignaling, type Signal, type Signaling, type SignalingOpener } from './signaling';

// Offer to handshake; ICE with a STUN server that answers slowly still fits, a path that does not exist does not.
const CONNECT_TIMEOUT_MS = 20_000;

// How long the offer waits for more routes once it has one, so a TURN server that never answers does not hold it up.
const INITIAL_GATHER_MS = 250;

// How long ICE gets with the routes in the offer and the answer before later ones cost a signal each.
const LATE_CANDIDATE_DELAY_MS = 250;

// The same ceiling the daemon holds a channel to once it is in; the handshake frames are a few hundred bytes.
const FRAME_CHARS = 16 * 1024 * 1024;
const HANDSHAKE_FRAME_CHARS = 4_096;

// A binary frame is a `bytes.read` reply or a live frame, and only ever one this client asked for.
const BINARY_FRAME_BYTES = Math.max(BYTES_REPLY_MAX_BYTES, LIVE_FRAME_MAX_BYTES);

// A deflated frame inflates to at most a frame's characters at four bytes each; anything larger is not one of ours.
const INFLATED_FRAME_BYTES = FRAME_CHARS * 4;

// How long a close waits for the channel to report closed before the peer goes anyway.
const CLOSE_GRACE_MS = 2_000;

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
    timeoutMs?: number;
    gatherMs?: number;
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

function concatBytes(chunks: Uint8Array[], totalLength: number): Uint8Array<ArrayBuffer> {
    const combined = new Uint8Array(totalLength);
    let offset = 0;

    for (const chunk of chunks) {
        combined.set(chunk, offset);
        offset += chunk.byteLength;
    }

    return combined;
}

export async function inflateFrame(deflated: Uint8Array<ArrayBuffer>, maxBytes: number = INFLATED_FRAME_BYTES): Promise<string> {
    const frame = new TextDecoder().decode(await inflateRaw(deflated, maxBytes));

    if (frame.length > FRAME_CHARS) {
        throw new Error('A deflated frame grew past the frame limit');
    }

    return frame;
}

export async function deflateFrame(utf8: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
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
 * The reading end of the machine's deflate stream, one `DecompressionStream('deflate-raw')` for the life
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
        let writeError: unknown = null;
        const writePromise = this.writer.write(deflated).catch((error: unknown) => {
            writeError = error;
            throw error;
        });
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

            if (writeError !== null) {
                throw writeError;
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
 * Close signaling once the DataChannel opens, then authenticate against its DTLS fingerprints
 * before reporting the link ready. Direct failures stay visible instead of falling back silently.
 */
export function webRtcLink(options: WebRtcLinkOptions): LinkOpener {
    const gathering = options.gathering ?? { full: false };

    return (url, events): Link => {
        const connectionId = randomToken(16);
        const assembler = new FrameAssembler();
        const binaryAssembler = new BinaryFrameAssembler();
        const deflatedAssembler = new DeflatedFrameAssembler();
        const streamAssembler = new StreamFrameAssembler();
        let streamInflater: StreamInflater | null = null;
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
        const lateCandidates = new LateCandidates();
        let lateTimer: ReturnType<typeof setTimeout> | null = null;
        // True once later routes may go out: the machine knows the attempt, and ICE had its moment without them.
        let lateAllowed = false;
        let channel: RTCDataChannel | null = null;
        let signaling: Signaling | null = null;
        let liveness: ChannelLiveness | null = null;
        let livenessTimer: ReturnType<typeof setInterval> | null = null;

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
            streamInflater?.close();
            streamInflater = null;
            clearTimeout(timer);
            if (livenessTimer !== null) {
                clearInterval(livenessTimer);
            }
            closeSignaling();
            const closingPeer = peer;
            if (closingPeer) {
                closingPeer.onconnectionstatechange = null;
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
                compression === DIRECT_STREAM_COMPRESSION &&
                typeof CompressionStream === 'function' &&
                data.length * 3 >= DIRECT_CLIENT_DEFLATE_MIN_BYTES;

            if (!shouldCheckCompress) {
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

            const utf8 = textEncoder.encode(data);

            // The machine inflates no frame past the upper bound, so a larger one goes as it is.
            if (utf8.byteLength < DIRECT_CLIENT_DEFLATE_MIN_BYTES || utf8.byteLength > DIRECT_DEFLATE_MAX_BYTES) {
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

                if (canDecompress && frame.compression?.includes(DIRECT_STREAM_COMPRESSION) === true) {
                    compression = DIRECT_STREAM_COMPRESSION;
                } else if (canDecompress && frame.compression?.includes(DIRECT_COMPRESSION) === true) {
                    compression = DIRECT_COMPRESSION;
                } else {
                    compression = null;
                }

                sendFrame(JSON.stringify(compression !== null ? { ...proof, compression } : proof));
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

        const deliver = (frame: string | Uint8Array | Promise<string | string[]>): void => {
            if (backlog === 0 && !(frame instanceof Promise)) {
                events.message(frame);
                return;
            }
            backlog += 1;
            delivered = delivered.then(async () => {
                try {
                    const ready = await frame;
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
                deliver(inflateFrame(result.frame));
            }
        };

        // Only a machine this client chose stream deflate with sends these, and only once it let the client in.
        const onStreamPiece = (piece: Uint8Array): void => {
            const result =
                authenticated && compression === DIRECT_STREAM_COMPRESSION
                    ? streamAssembler.push(piece, DIRECT_STREAM_PAYLOAD_MAX_BYTES)
                    : ({ kind: 'invalid' } as const);
            if (result.kind === 'invalid') {
                end(i18next.t('machines:direct.badFrame'));
                return;
            }
            if (result.kind === 'frame') {
                streamInflater ??= new StreamInflater();
                deliver(streamInflater.inflate(result.frame));
            }
        };

        const onPiece = (data: unknown): void => {
            if (ended) {
                return;
            }
            // Every piece is a sign of life, so a connection busy with a large frame is never pinged.
            liveness?.heard();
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
            const result = assembler.push(piece, authenticated ? FRAME_CHARS : HANDSHAKE_FRAME_CHARS);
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

        const negotiate = async (routeServers: RTCIceServer[]): Promise<void> => {
            const created = (options.createPeer ?? ((configuration) => new RTCPeerConnection(configuration)))({
                iceServers: mergeIceServers(options.iceServers, routeServers)
            });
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
                if (created.connectionState === 'failed') {
                    end(
                        routeServers.some((server) => (Array.isArray(server.urls) ? server.urls : [server.urls]).some((url) => /^turns?:/.test(url)))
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
            created.addEventListener('icegatheringstatechange', askForTurn, { signal: closing.signal });
            await created.setLocalDescription(await created.createOffer());
            const gatherMs = options.gatherMs ?? ICE_GATHER_TIMEOUT_MS;
            await gatheredForOffer(created, gathering.full ? gatherMs : INITIAL_GATHER_MS, gatherMs, closing.signal);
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

        const open = options.signaling ?? ((address: string) => socketSignaling(address, options.createSocket));
        const opened = open(url)(connectionId, {
            ready: (routeServers) => {
                if (!ended) {
                    void negotiate(routeServers ?? []).catch((e) => end(i18next.t('machines:direct.setupFailed', { reason: messageOf(e) })));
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

/*
 * Waits until the offer has routes worth sending: ICE is done, or `initialMs` passed and there is at least
 * one. Most offers carry every route, and what is found after it follows as `LateCandidates`.
 * `closing` ends the wait early.
 */
function gatheredForOffer(peer: RTCPeerConnection, initialMs: number, timeoutMs: number, closing: AbortSignal): Promise<void> {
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
            if (peer.iceGatheringState === 'complete' || (initialElapsed && hasCandidate(peer.localDescription?.sdp))) {
                done();
            }
        };

        const initialTimer = setTimeout(() => {
            initialElapsed = true;
            check();
        }, initialMs);
        const timer = setTimeout(done, timeoutMs);
        peer.addEventListener('icegatheringstatechange', check);
        peer.addEventListener('icecandidate', check);
        closing.addEventListener('abort', done);
    });
}
