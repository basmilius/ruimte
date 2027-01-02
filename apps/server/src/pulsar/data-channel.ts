import { promisify } from 'node:util';
import { constants as zlibConstants, createDeflateRaw, createInflateRaw, deflateRaw, inflateRaw } from 'node:zlib';
import {
    decodeStreamPayload,
    decodeWindowPayload,
    DeflatedFrameAssembler,
    DIRECT_BINARY_PIECE_BYTES,
    DIRECT_COMPRESSION,
    DIRECT_DEFLATE_MAX_BYTES,
    DIRECT_DEFLATE_MIN_BYTES,
    DIRECT_HANDSHAKE_FRAME_CHARS,
    DIRECT_PIECE_CHARS,
    DIRECT_STREAM_MAX_BYTES,
    DIRECT_STREAM_PAYLOAD_MAX_BYTES,
    DIRECT_WINDOWS,
    DIRECT_WINDOWS_COMPRESSION,
    encodeStreamPayload,
    encodeWindowPayload,
    FrameAssembler,
    isBinaryPiece,
    isDeflatedPiece,
    isStreamPiece,
    splitBinaryFrame,
    splitDeflatedFrame,
    splitFrame,
    splitStreamFrame,
    StreamFrameAssembler,
    type DirectCompression
} from '@ruimte/contracts';
import type { RTCDataChannel } from 'werift';
import { LOW_WATER_MARK, SOCKET_BACKPRESSURE_LIMIT, type OutputShare } from '../backpressure.ts';
import { errorText } from '../error-text.ts';
import type { ClientChannel } from '../wire.ts';

/* What the adapter needs of a DataChannel. werift's is one; a test hands in a fake with the same few members. */
export interface RawDataChannel {
    readonly readyState: 'connecting' | 'open' | 'closing' | 'closed';
    readonly bufferedAmount: number;
    bufferedAmountLowThreshold: number;
    send(data: string | Uint8Array): void;
    close(): void;
    onMessage(listener: (data: string | Uint8Array) => void): void;
    onState(listener: (state: RawDataChannel['readyState']) => void): void;
    onBufferedAmountLow(listener: () => void): void;
}

export function fromWerift(channel: RTCDataChannel): RawDataChannel {
    return {
        get readyState() {
            return channel.readyState;
        },
        get bufferedAmount() {
            return channel.bufferedAmount;
        },
        get bufferedAmountLowThreshold() {
            return channel.bufferedAmountLowThreshold;
        },
        set bufferedAmountLowThreshold(value: number) {
            channel.bufferedAmountLowThreshold = value;
        },
        send: (data) => channel.send(typeof data === 'string' ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength)),
        close: () => channel.close(),
        onMessage: (listener) => {
            channel.onMessage.subscribe((data) => listener(data));
        },
        onState: (listener) => {
            channel.stateChanged.subscribe((state) => listener(state));
        },
        onBufferedAmountLow: (listener) => {
            channel.bufferedAmountLow.subscribe(() => listener());
        }
    };
}

// Before the handshake a frame is a challenge answer of a few hundred bytes; nothing larger is read from a stranger.
export const UNAUTHENTICATED_FRAME_CHARS = DIRECT_HANDSHAKE_FRAME_CHARS;

// The same ceiling Bun puts on a WebSocket message by default, so a frame that fits one fits the other.
export const AUTHENTICATED_FRAME_CHARS = 16 * 1024 * 1024;

/* A DataChannel as a client's channel, with the frames it receives handed to whoever reads them right now. */
export interface DirectChannel extends ClientChannel {
    readonly isOpen: boolean;
    /* Replaces whoever read frames before, with the largest frame the new reader accepts. */
    receiveWith(listener: (frame: string) => void, maxChars: number): void;
    /* Nobody reads for now: `frames`, and what arrives after them, wait for the next reader. */
    holdFrames(frames: readonly string[], maxChars: number): void;
    /* Hands the pieces of a binary frame to a reader from then on. Without one such a piece is read as text, which closes the channel. */
    receiveBinaryWith(listener: (piece: Uint8Array) => void): void;
    /* From the next frame on, outbound text frames go deflated; the stream modes also accept compressed inbound frames and share a window between the frames of one terminal or chat. */
    deflate(mode?: DirectCompression): void;
    /* Accepts stateless deflated inbound frames without deflating outbound frames (for older peers offering only `deflate-raw`). */
    acceptDeflated(): void;
    /* Sends binary frames over a second channel from then on, so a lost packet of a file or a picture holds no text up. Too late once one went over this channel, since a stream's frames would overtake each other. */
    carryBinaryOver(bulk: RawDataChannel): boolean;
    readonly compression: DirectCompression | null;
}

/*
 * How much the DataChannel may hold before a binary piece waits here instead: two pieces, so the
 * pipe stays full while a text frame never queues behind more than that.
 */
export const BINARY_LANE_BYTES = DIRECT_BINARY_PIECE_BYTES;

/*
 * How much the DataChannel may hold before a text piece waits here instead. werift wakes every send
 * that waits on its queue at each acknowledgement, so a queue of hundreds of frames slows every byte
 * down: 8 MB took 4 s handed over at once and under 0.5 s in portions (`scripts/measure-wire.ts`).
 */
export const TEXT_LANE_BYTES = 256 * 1024;

const compress = promisify(deflateRaw);
const textDecoder = new TextDecoder();

/*
 * Frames deflated against one window tell whoever sees their sizes on the wire whether one repeats another,
 * so a frame shares a window only with its own source: a terminal's output with that terminal's, a chat's
 * events and status with that chat's, and the replies to one request that its sender named as repeating
 * (`send`). Everything else, a reply with a file in it among them, is deflated on its own. An event is read
 * from its text; one this does not recognize only loses the window.
 */
const WINDOW_SOURCE = /^\{"type":"event","event":"(session\.output|chat\.event|chat\.status)","payload":\{"(?:sessionId|chatId)":"([^"\\]{1,128})"/;

interface WindowSource {
    source: string;
    /* Set on a frame that shares the window its source has and never takes one: every client hears the status of every chat. */
    joins: boolean;
}

export function streamWindowOf(frame: string): WindowSource | null {
    const match = WINDOW_SOURCE.exec(frame);

    if (match === null) {
        return null;
    }

    return { source: `${match[1] === 'session.output' ? 'terminal' : 'chat'}:${match[2]}`, joins: match[1] === 'chat.status' };
}

interface StreamWindow {
    readonly index: number;
    readonly deflater: ZlibStreamDeflater;
    /* Whether another source had it before, whose frames must not be seen in the sizes of this one's. */
    readonly fresh: boolean;
}

/* The deflate streams of a channel, each with one source at a time. A source without one takes that of the source quiet the longest. */
class StreamWindows {
    private readonly deflaters: ZlibStreamDeflater[] = [];
    // In the order they were last used.
    private readonly bySource = new Map<string, number>();
    private readonly limit: number;

    constructor(limit: number) {
        this.limit = limit;
    }

    has(source: string): boolean {
        return this.bySource.has(source);
    }

    take(source: string): StreamWindow {
        const held = this.bySource.get(source);

        if (held !== undefined) {
            this.bySource.delete(source);
            this.bySource.set(source, held);

            return { index: held, deflater: this.deflaters[held]!, fresh: false };
        }

        const unused = this.deflaters.length;

        if (unused < this.limit) {
            const deflater = new ZlibStreamDeflater();
            this.deflaters.push(deflater);
            this.bySource.set(source, unused);

            return { index: unused, deflater, fresh: false };
        }

        const [quietest, index] = this.bySource.entries().next().value!;
        this.bySource.delete(quietest);
        this.bySource.set(source, index);

        return { index, deflater: this.deflaters[index]!, fresh: true };
    }

    destroy(): void {
        for (const deflater of this.deflaters) {
            deflater.destroy();
        }
    }
}

/*
 * What waits to be inflated for a peer before the channel closes. Inflating is the slow step, so a peer
 * that sends faster than this side inflates would otherwise fill memory without ever being refused.
 */
export const INBOUND_BACKLOG_FRAMES = 4_096;
const INBOUND_BACKLOG_BYTES = 2 * DIRECT_DEFLATE_MAX_BYTES;

/* One raw DEFLATE stream: frames after each other share its 32 KiB window. The channel asks for one batch at a time. */
class ZlibStreamDeflater {
    private readonly stream = createDeflateRaw({ level: 6 });
    private readonly chunks: Buffer[] = [];
    private fail: ((error: Error) => void) | null = null;

    constructor() {
        this.stream.on('data', (chunk: Buffer) => this.chunks.push(chunk));
        this.stream.on('error', (error) => this.fail?.(error));
        this.stream.on('close', () => this.fail?.(new Error('The deflate stream closed')));
    }

    /* `fresh` cuts the window first, so nothing in these frames is deflated against what went before. */
    deflate(frames: readonly Buffer[], fresh: boolean): Promise<Uint8Array<ArrayBuffer>> {
        return new Promise((resolve, reject) => {
            this.fail = reject;

            if (fresh) {
                this.stream.flush(zlibConstants.Z_FULL_FLUSH);
            }

            // One write: every write is a trip to the thread pool of its own.
            this.stream.write(frames.length === 1 ? frames[0]! : Buffer.concat(frames));

            this.stream.flush(zlibConstants.Z_SYNC_FLUSH, () => {
                try {
                    resolve(
                        encodeStreamPayload(
                            Buffer.concat(this.chunks.splice(0)),
                            frames.map((frame) => frame.byteLength)
                        )
                    );
                } catch (e) {
                    reject(e);
                }
            });
        });
    }

    destroy(): void {
        this.stream.destroy();
    }
}

/* The reading end of a peer's stream. It stops at the length a frame declared, so a frame that lies about it inflates no further. */
class ZlibStreamInflater {
    private readonly stream = createInflateRaw();
    private chunks: Buffer[] = [];
    private total = 0;
    private limit = 0;
    private fail: ((error: Error) => void) | null = null;

    constructor() {
        this.stream.on('data', (chunk: Buffer) => {
            this.total += chunk.byteLength;

            if (this.total > this.limit) {
                this.fail?.(new Error('A stream frame inflated past the length it declared'));

                return;
            }

            this.chunks.push(chunk);
        });
        this.stream.on('error', (error) => this.fail?.(error));
        // A peer that ends the stream has nothing more to say on it; the flush that waits would never come back.
        this.stream.on('end', () => this.fail?.(new Error('The peer ended the deflate stream')));
    }

    inflate(deflated: Uint8Array, rawBytes: number): Promise<Buffer> {
        return new Promise((resolve, reject) => {
            this.chunks = [];
            this.total = 0;
            this.limit = rawBytes;
            this.fail = (error) => {
                this.fail = null;
                this.stream.destroy();
                reject(error);
            };

            // A stream a peer ended takes no more: the write fails without an error event.
            this.stream.write(deflated, (error) => {
                if (error) {
                    this.fail?.(error);
                }
            });
            this.stream.flush(zlibConstants.Z_SYNC_FLUSH, () => {
                if (this.total !== rawBytes) {
                    this.fail?.(new Error('A stream frame did not inflate to the length it declared'));

                    return;
                }

                this.fail = null;
                resolve(Buffer.concat(this.chunks, this.total));
            });
        });
    }

    destroy(): void {
        this.fail = null;
        this.stream.destroy();
    }
}

function inflateStateless(deflated: Uint8Array): Promise<string> {
    return new Promise((resolve, reject) => {
        inflateRaw(deflated, { maxOutputLength: DIRECT_DEFLATE_MAX_BYTES }, (error, output) => {
            if (error) {
                reject(error);

                return;
            }

            resolve(output.toString('utf8'));
        });
    });
}

/*
 * A direct channel carries less than a terminal prints (`scripts/measure-latency.ts`), so terminal output
 * waits in the output gate per session and a quiet terminal's echo waits behind one slice of a busy one,
 * not behind its backlog. The budget is above the threshold the drain rides on, so the drain still comes.
 */
const DIRECT_OUTPUT_SHARE: Pick<OutputShare, 'budget' | 'backlogChars' | 'sliceChars'> = {
    budget: 2 * BINARY_LANE_BYTES,
    backlogChars: 4 * 1_048_576,
    sliceChars: DIRECT_PIECE_CHARS
};

/*
 * A frame is split into pieces below the peer's max-message-size and joined again on arrival (see
 * `splitFrame` and `splitBinaryFrame`). On a channel that chose a stream mode, a frame with a
 * source (`streamWindowOf`) goes deflated against that source's earlier frames, with every such frame that
 * waits in one pass through the compressor; every other frame is deflated on its own. Text pieces,
 * deflated ones among them, wait in a lane in the order they were sent and go while the DataChannel holds no more than `TEXT_LANE_BYTES`; binary
 * pieces (a live frame, a `bytes.read` reply) wait in a lane of their own and go only while no text
 * waits and the DataChannel holds no more than `BINARY_LANE_BYTES`, so a keyframe never sits in front
 * of a reply or terminal output. Every peer joins each kind with an assembler of its own, so they may interleave.
 * A binary reply yields to all of that: it goes while both lanes are empty, whole, since a peer joins the
 * pieces of every binary frame with one assembler. `bufferedAmount` leaves it out, or a download would hold
 * terminal output back at the gate, but the backpressure limit counts it.
 *
 * The rest is shaped after Bun's socket, because the output gate reads it that way: `send` answers
 * the bytes of the whole frame once accepted for preparation or delivery and 0 when refused,
 * `bufferedAmount` counts the DataChannel, the lanes and pending input, and a drain comes once they
 * are under the gate's low-water mark. Pending input can pause shared output or make the gate drop
 * replaceable output and repair it with a screen after compression, even when the compressed bytes fit.
 * A frame past the socket's backpressure limit closes the channel, as Bun closes a socket there.
 */
export function directChannel(
    raw: RawDataChannel,
    backpressureLimit: number = SOCKET_BACKPRESSURE_LIMIT,
    deflate: (data: string) => Promise<Uint8Array> = compress
): DirectChannel {
    const closeListeners: Array<() => void> = [];
    const drainListeners: Array<() => void> = [];
    const textDrainListeners: Array<() => void> = [];
    const assembler = new FrameAssembler();
    const deflatedAssembler = new DeflatedFrameAssembler();
    const streamAssembler = new StreamFrameAssembler();
    let reader: ((frame: string) => void) | null = null;
    let binaryReader: ((piece: Uint8Array) => void) | null = null;
    const waiting: string[] = [];
    let maxChars = UNAUTHENTICATED_FRAME_CHARS;
    let closed = false;
    let compression: DirectCompression | null = null;
    let acceptsDeflated = false;
    let windows: StreamWindows | null = null;
    const streamInflaters = new Map<number, ZlibStreamInflater>();
    let incomingBacklog = 0;
    let incomingBytes = 0;
    let incomingChain: Promise<void> = Promise.resolve();
    const textLane: Array<{ piece: string | Uint8Array; bytes: number }> = [];
    const lane: Uint8Array[] = [];
    const yielding: Uint8Array[][] = [];
    let yieldingBytes = 0;
    // The pieces left of the reply that is going out.
    let leaving: Uint8Array[] = [];
    // Without a `window` a frame goes around the streams.
    const pendingText: Array<{ data: string; bytes: number; window: WindowSource | null }> = [];
    let preparing = false;
    let pendingBytes = 0;
    let laneBytes = 0;
    let textLaneBytes = 0;
    let bulk: RawDataChannel | null = null;
    let sentBinary = false;

    // Both channels share one connection, so what waits in either is ahead of the next piece.
    const held = (): number => raw.bufferedAmount + (bulk?.bufferedAmount ?? 0);
    const bufferedAmount = (): number => held() + laneBytes + pendingBytes;
    // With a channel of its own for binary frames, the first one holds nothing but text.
    const textAhead = (): number => raw.bufferedAmount + textLaneBytes + pendingBytes;

    const sendBinaryPiece = (piece: Uint8Array): void => {
        sentBinary = true;
        (bulk ?? raw).send(piece);
    };

    raw.bufferedAmountLowThreshold = BINARY_LANE_BYTES;

    const finish = (): void => {
        if (closed) {
            return;
        }
        closed = true;
        reader = null;
        binaryReader = null;
        waiting.length = 0;
        pendingText.length = 0;
        textLane.length = 0;
        lane.length = 0;
        yielding.length = 0;
        leaving = [];
        yieldingBytes = 0;
        pendingBytes = 0;
        laneBytes = 0;
        textLaneBytes = 0;
        windows?.destroy();
        windows = null;
        for (const inflater of streamInflaters.values()) {
            inflater.destroy();
        }
        streamInflaters.clear();
        for (const listener of closeListeners.splice(0)) {
            listener();
        }
    };

    const close = (): void => {
        if (raw.readyState !== 'closed') {
            raw.close();
        }
        if (bulk !== null && bulk.readyState !== 'closed') {
            bulk.close();
        }
        finish();
    };

    // Every piece is under the size the peer accepts, so a throw means the channel is going away under us.
    const refused = (e: unknown): void => {
        console.warn('A direct channel refused a frame:', errorText(e));
        close();
    };

    const pump = (yields = true): void => {
        try {
            while (!closed && textLane.length > 0 && raw.bufferedAmount <= TEXT_LANE_BYTES) {
                const { piece, bytes } = textLane.shift()!;
                laneBytes -= bytes;
                textLaneBytes -= bytes;
                raw.send(piece);
            }
            while (!closed && textLane.length === 0 && !preparing && pendingText.length === 0 && held() <= BINARY_LANE_BYTES) {
                if (leaving.length === 0 && lane.length > 0) {
                    const piece = lane.shift()!;
                    laneBytes -= piece.byteLength;
                    sendBinaryPiece(piece);
                    continue;
                }

                if (!yields) {
                    return;
                }

                if (leaving.length === 0) {
                    leaving = yielding.shift() ?? [];
                }

                const piece = leaving.shift();

                if (piece === undefined) {
                    return;
                }

                yieldingBytes -= piece.byteLength;
                sendBinaryPiece(piece);
            }
        } catch (e) {
            refused(e);
        }
    };

    const drained = (): void => {
        if (textAhead() < DIRECT_OUTPUT_SHARE.budget) {
            for (const listener of textDrainListeners) {
                listener();
            }
        }

        if (closed || bufferedAmount() > LOW_WATER_MARK) {
            return;
        }

        for (const listener of drainListeners) {
            if (closed || bufferedAmount() > LOW_WATER_MARK) {
                return;
            }

            listener();
        }
    };

    /* Whether `bytes` more fit the limit; a peer that is further behind than that is closed. */
    const admits = (bytes: number): boolean => {
        const queued = bufferedAmount() + yieldingBytes;

        if (queued + Math.max(1, bytes) <= backpressureLimit) {
            return true;
        }

        console.warn(`A direct channel closed with ${queued} bytes still queued for a client that does not keep up.`);
        close();

        return false;
    };

    const queuePiece = (piece: string | Uint8Array, bytes: number): void => {
        textLane.push({ piece, bytes });
        laneBytes += bytes;
        textLaneBytes += bytes;
    };

    const queueText = (data: string, bytes: number, deflated: Uint8Array | null): void => {
        if (deflated !== null && deflated.byteLength < bytes) {
            for (const piece of splitDeflatedFrame(deflated)) {
                queuePiece(piece, piece.byteLength);
            }
        } else {
            for (const piece of splitFrame(data)) {
                queuePiece(piece, Buffer.byteLength(piece));
            }
        }
    };

    const queueStream = (payload: Uint8Array): void => {
        for (const piece of splitStreamFrame(payload)) {
            queuePiece(piece, piece.byteLength);
        }
    };

    const prepareText = (): void => {
        if (closed || preparing) {
            return;
        }

        while (pendingText.length > 0) {
            const frame = pendingText.shift()!;

            if (frame.window !== null && windows !== null && (!frame.window.joins || windows.has(frame.window.source))) {
                const { source } = frame.window;
                const batch = [frame];
                let batchBytes = frame.bytes;

                // What piled up behind the last pass goes in this one, so a burst costs one pass and not one per frame.
                while (pendingText[0]?.window?.source === source && batchBytes + pendingText[0].bytes <= DIRECT_STREAM_MAX_BYTES) {
                    batchBytes += pendingText[0].bytes;
                    batch.push(pendingText.shift()!);
                }

                preparing = true;
                const window = windows.take(source);

                void (async () => {
                    const payload = await window.deflater.deflate(
                        batch.map((queued) => Buffer.from(queued.data, 'utf8')),
                        window.fresh
                    );

                    if (closed) {
                        return;
                    }

                    pendingBytes -= batchBytes;
                    queueStream(compression === DIRECT_WINDOWS_COMPRESSION ? encodeWindowPayload(window.index, payload) : payload);
                    preparing = false;
                    prepareText();
                    pump();
                    drained();
                })().catch((e) => {
                    // Closing ends the stream under a pass that still runs; that is no refusal.
                    if (!closed) {
                        refused(e);
                    }
                });

                break;
            }

            if (compression !== null && frame.bytes >= DIRECT_DEFLATE_MIN_BYTES) {
                preparing = true;

                void (async () => {
                    let deflated: Uint8Array | null = null;

                    try {
                        deflated = await deflate(frame.data);
                    } catch {
                        // Plain text is safe before any piece goes out; yield even if the compressor threw synchronously.
                        await Promise.resolve();
                    }

                    if (closed) {
                        return;
                    }

                    pendingBytes -= Math.max(1, frame.bytes);
                    queueText(frame.data, frame.bytes, deflated);
                    preparing = false;
                    prepareText();
                    pump();
                    // Input can shrink below the low mark without the raw channel ever crossing its drain threshold.
                    drained();
                })().catch(refused);

                break;
            }

            pendingBytes -= Math.max(1, frame.bytes);
            queueText(frame.data, frame.bytes, null);
        }
    };

    const deliverFrame = (frame: string): void => {
        if (closed) {
            return;
        }

        if (reader) {
            reader(frame);

            return;
        }

        // The peer may speak first, a moment before this side has anyone reading; that frame waits rather than vanishes.
        waiting.push(frame);
    };

    const enqueueIncoming = (bytes: number, task: () => Promise<readonly string[]> | readonly string[]): void => {
        if (incomingBacklog >= INBOUND_BACKLOG_FRAMES || incomingBytes + bytes > INBOUND_BACKLOG_BYTES) {
            console.warn(
                `A direct channel closed with ${incomingBacklog} frames (${incomingBytes} bytes) waiting to be inflated for a peer that sends faster than that.`
            );
            close();

            return;
        }

        incomingBacklog += 1;
        incomingBytes += bytes;

        incomingChain = incomingChain.then(async () => {
            try {
                if (closed) {
                    return;
                }

                for (const frame of await task()) {
                    // A frame within the bytes it may inflate to can still be past what this reader takes.
                    if (frame.length > maxChars) {
                        throw new Error('A deflated frame is larger than a frame may be');
                    }

                    deliverFrame(frame);
                }
            } catch (e) {
                if (!closed) {
                    console.warn('A direct channel sent a frame that does not inflate:', errorText(e));
                    close();
                }
            } finally {
                incomingBacklog -= 1;
                incomingBytes -= bytes;
            }
        });
    };

    raw.onState((state) => {
        if (state === 'closed') {
            finish();
        }
    });
    const onLow = (): void => {
        if (closed) {
            return;
        }

        // What waits at the gate goes before the next piece of a reply that yields.
        pump(false);
        drained();
        pump();
    };

    raw.onBufferedAmountLow(onLow);
    raw.onMessage((data) => {
        if (closed) {
            return;
        }

        if (typeof data !== 'string') {
            if (binaryReader !== null && isBinaryPiece(data)) {
                binaryReader(data);

                return;
            }

            if (isDeflatedPiece(data)) {
                if (!acceptsDeflated) {
                    close();

                    return;
                }

                const result = deflatedAssembler.push(data, DIRECT_DEFLATE_MAX_BYTES);

                if (result.kind === 'invalid') {
                    close();

                    return;
                }

                if (result.kind === 'frame') {
                    const compressed = result.frame;
                    enqueueIncoming(compressed.byteLength, async () => [await inflateStateless(compressed)]);
                }

                return;
            }

            if (isStreamPiece(data)) {
                if (windows === null) {
                    close();

                    return;
                }

                const result = streamAssembler.push(data, DIRECT_STREAM_PAYLOAD_MAX_BYTES);

                if (result.kind === 'invalid') {
                    close();

                    return;
                }

                if (result.kind === 'frame') {
                    // Refused on what it declares, before a byte of it is inflated.
                    const named = compression === DIRECT_WINDOWS_COMPRESSION ? decodeWindowPayload(result.frame) : { window: 0, payload: result.frame };
                    const unpacked = named === null ? null : decodeStreamPayload(named.payload);

                    if (named === null || unpacked === null) {
                        close();

                        return;
                    }

                    const inflater = streamInflaters.get(named.window) ?? new ZlibStreamInflater();
                    streamInflaters.set(named.window, inflater);

                    enqueueIncoming(result.frame.byteLength, async () => {
                        const inflated = await inflater.inflate(unpacked.deflated, unpacked.rawBytes);
                        let offset = 0;

                        return unpacked.frameBytes.map((bytes) => inflated.toString('utf8', offset, (offset += bytes)));
                    });
                }

                return;
            }
        }

        const piece = typeof data === 'string' ? data : textDecoder.decode(data);
        const result = assembler.push(piece, maxChars);

        if (result.kind === 'invalid') {
            // A peer that sends what no client of ours sends is not one to keep reading from.
            close();

            return;
        }

        if (result.kind !== 'frame') {
            return;
        }

        if (incomingBacklog === 0) {
            deliverFrame(result.frame);

            return;
        }

        const frame = result.frame;
        enqueueIncoming(frame.length, () => [frame]);
    });

    return {
        get isOpen() {
            return !closed && raw.readyState === 'open';
        },
        get compression() {
            return compression;
        },
        outputShare: {
            ...DIRECT_OUTPUT_SHARE,
            textAhead,
            onTextDrain: (listener) => {
                textDrainListeners.push(listener);
            }
        },
        receiveWith(listener, limit) {
            reader = listener;
            maxChars = limit;
            for (const frame of waiting.splice(0)) {
                if (closed || reader !== listener) {
                    return;
                }
                listener(frame);
            }
        },
        holdFrames(frames, limit) {
            reader = null;
            maxChars = limit;
            waiting.unshift(...frames);
        },
        receiveBinaryWith(listener) {
            binaryReader = listener;
        },
        send(data, repeats) {
            if (closed || raw.readyState !== 'open') {
                return 0;
            }
            const bytes = typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength;
            if (!admits(bytes)) {
                return 0;
            }
            if (typeof data !== 'string') {
                for (const piece of splitBinaryFrame(data)) {
                    lane.push(piece);
                    laneBytes += piece.byteLength;
                }
                pump();
                return closed ? 0 : bytes;
            }
            let window: WindowSource | null = null;

            if (windows !== null && bytes <= DIRECT_STREAM_MAX_BYTES) {
                // With one window for everything, a reply would only take it from the chat or terminal that streams.
                const named = repeats !== undefined && compression === DIRECT_WINDOWS_COMPRESSION;
                window = named ? { source: `reply:${repeats}`, joins: false } : streamWindowOf(data);
            }

            pendingText.push({ data, bytes, window });
            // Even an empty frame retains a queue entry and eventually emits a framing byte.
            pendingBytes += Math.max(1, bytes);
            prepareText();
            // A throw here means half a frame may be out and the stream after it would not parse, so the channel goes.
            pump();
            return closed ? 0 : bytes;
        },
        sendYielding(data) {
            if (closed || raw.readyState !== 'open' || !admits(data.byteLength)) {
                return;
            }

            const pieces = splitBinaryFrame(data);
            yielding.push(pieces);

            for (const piece of pieces) {
                yieldingBytes += piece.byteLength;
            }

            pump();
        },
        deflate(mode: DirectCompression = DIRECT_COMPRESSION) {
            compression = mode;

            if (mode !== DIRECT_COMPRESSION) {
                acceptsDeflated = true;
                windows ??= new StreamWindows(mode === DIRECT_WINDOWS_COMPRESSION ? DIRECT_WINDOWS : 1);
            }
        },
        acceptDeflated() {
            acceptsDeflated = true;
        },
        carryBinaryOver(channel) {
            if (closed || bulk !== null || sentBinary || channel.readyState !== 'open') {
                return false;
            }

            bulk = channel;
            // Half each, so while the two together hold too much, one of them still has to report that it drained.
            raw.bufferedAmountLowThreshold = BINARY_LANE_BYTES / 2;
            channel.bufferedAmountLowThreshold = BINARY_LANE_BYTES / 2;
            channel.onBufferedAmountLow(onLow);
            channel.onState((state) => {
                if (state === 'closed') {
                    close();
                }
            });

            return true;
        },
        bufferedAmount,
        // A DataChannel has no close code or reason on the wire; the peer only sees the channel end.
        close: () => close(),
        onClose(listener) {
            if (closed) {
                listener();
                return;
            }
            closeListeners.push(listener);
        },
        onDrain(listener) {
            drainListeners.push(listener);
        }
    };
}
