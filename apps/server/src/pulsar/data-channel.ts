import { promisify } from 'node:util';
import { constants as zlibConstants, createDeflateRaw, createInflateRaw, deflateRaw, inflateRaw } from 'node:zlib';
import {
    decodeStreamPayload,
    DeflatedFrameAssembler,
    DIRECT_BINARY_PIECE_BYTES,
    DIRECT_COMPRESSION,
    DIRECT_DEFLATE_MIN_BYTES,
    DIRECT_PIECE_CHARS,
    DIRECT_STREAM_COMPRESSION,
    encodeStreamPayload,
    FrameAssembler,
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
    readonly label: string;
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
        get label() {
            return channel.label;
        },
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
export const UNAUTHENTICATED_FRAME_CHARS = 4_096;

// The same ceiling Bun puts on a WebSocket message by default, so a frame that fits one fits the other.
export const AUTHENTICATED_FRAME_CHARS = 16 * 1024 * 1024;

/* A DataChannel as a client's channel, with the frames it receives handed to whoever reads them right now. */
export interface DirectChannel extends ClientChannel {
    readonly label: string;
    readonly isOpen: boolean;
    /* Replaces whoever read frames before, with the largest frame the new reader accepts. */
    receiveWith(listener: (frame: string) => void, maxChars: number): void;
    /* From the next frame on, outbound text frames go deflated; stream mode also accepts compressed inbound frames. */
    deflate(mode?: DirectCompression): void;
    /* Accepts stateless deflated inbound frames without deflating outbound frames (for older peers offering only `deflate-raw`). */
    acceptDeflated(): void;
    readonly deflating: boolean;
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

/* Persistent raw-DEFLATE compressor using `Z_SYNC_FLUSH` so small frames share a 32 KiB sliding window. */
class ZlibStreamDeflater {
    private readonly stream = createDeflateRaw({ level: 6 });
    private destroyed = false;

    constructor() {
        this.stream.on('error', () => undefined);
    }

    deflate(data: string): Promise<Uint8Array<ArrayBuffer>> {
        if (this.destroyed) {
            return Promise.reject(new Error('Deflate stream is closed'));
        }

        const utf8 = Buffer.from(data, 'utf8');

        return new Promise((resolve, reject) => {
            const chunks: Buffer[] = [];
            let settled = false;

            const cleanup = (): void => {
                this.stream.off('data', onData);
                this.stream.off('error', onError);
                this.stream.off('close', onClose);
            };

            const fail = (error: Error): void => {
                if (settled) {
                    return;
                }

                settled = true;
                cleanup();
                reject(error);
            };

            const onData = (chunk: Buffer): void => {
                chunks.push(chunk);
            };

            const onError = (error: Error): void => {
                fail(error);
            };

            const onClose = (): void => {
                fail(new Error('Deflate stream closed'));
            };

            this.stream.on('data', onData);
            this.stream.on('error', onError);
            this.stream.on('close', onClose);
            this.stream.write(utf8);
            this.stream.flush(zlibConstants.Z_SYNC_FLUSH, () => {
                if (settled) {
                    return;
                }

                settled = true;
                cleanup();

                if (this.destroyed) {
                    reject(new Error('Deflate stream closed'));

                    return;
                }

                try {
                    const flushed = chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks);
                    resolve(encodeStreamPayload(flushed, utf8.byteLength));
                } catch (error) {
                    reject(error instanceof Error ? error : new Error(String(error)));
                }
            });
        });
    }

    destroy(): void {
        if (this.destroyed) {
            return;
        }

        this.destroyed = true;
        this.stream.destroy();
    }
}

/* Persistent raw-DEFLATE decompressor that bounds every chunk before buffering to stop decompression bombs. */
class ZlibStreamInflater {
    private readonly stream = createInflateRaw();
    private destroyed = false;

    constructor() {
        this.stream.on('error', () => undefined);
    }

    inflate(deflated: Uint8Array, rawBytes: number, maxBytes: number, maxChars: number): Promise<string> {
        if (this.destroyed) {
            return Promise.reject(new Error('Inflate stream is closed'));
        }

        if (rawBytes > maxBytes) {
            this.destroy();

            return Promise.reject(new Error('A deflated frame grew past the frame limit'));
        }

        return new Promise((resolve, reject) => {
            const chunks: Buffer[] = [];
            let total = 0;
            let settled = false;

            const cleanup = (): void => {
                this.stream.off('data', onData);
                this.stream.off('error', onError);
                this.stream.off('end', onEnd);
                this.stream.off('close', onClose);
            };

            const fail = (error: Error): void => {
                if (settled) {
                    return;
                }

                settled = true;
                cleanup();
                this.destroy();
                reject(error);
            };

            const onData = (chunk: Buffer): void => {
                if (settled) {
                    return;
                }

                total += chunk.byteLength;

                if (total > rawBytes || total > maxBytes) {
                    fail(new Error('A deflated frame grew past the frame limit'));

                    return;
                }

                chunks.push(chunk);
            };

            const onError = (error: Error): void => {
                fail(error);
            };

            const onEnd = (): void => {
                fail(new Error('Inflate stream ended unexpectedly'));
            };

            const onClose = (): void => {
                fail(new Error('Inflate stream closed'));
            };

            this.stream.on('data', onData);
            this.stream.on('error', onError);
            this.stream.on('end', onEnd);
            this.stream.on('close', onClose);
            this.stream.write(deflated);
            this.stream.flush(zlibConstants.Z_SYNC_FLUSH, () => {
                if (settled) {
                    return;
                }

                settled = true;
                cleanup();

                if (this.destroyed || total !== rawBytes) {
                    this.destroy();
                    reject(new Error('Inflated stream frame did not match declared length'));

                    return;
                }

                const combined = chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks, total);
                const text = combined.toString('utf8');

                if (text.length > maxChars) {
                    this.destroy();
                    reject(new Error('A deflated frame grew past the frame limit'));

                    return;
                }

                resolve(text);
            });
        });
    }

    destroy(): void {
        if (this.destroyed) {
            return;
        }

        this.destroyed = true;
        this.stream.destroy();
    }
}

function inflateStateless(deflated: Uint8Array, maxBytes: number, maxChars: number): Promise<string> {
    return new Promise((resolve, reject) => {
        inflateRaw(deflated, { maxOutputLength: maxBytes }, (error, output) => {
            if (error) {
                reject(error);

                return;
            }

            const text = output.toString('utf8');

            if (text.length > maxChars) {
                reject(new Error('A deflated frame grew past the frame limit'));

                return;
            }

            resolve(text);
        });
    });
}

/*
 * A direct channel carries less than a terminal prints (`scripts/measure-latency.ts`), so terminal output
 * waits in the output gate per session and a quiet terminal's echo waits behind one slice of a busy one,
 * not behind its backlog. The budget is above the threshold the drain rides on, so the drain still comes.
 */
const DIRECT_OUTPUT_SHARE: OutputShare = {
    budget: 2 * BINARY_LANE_BYTES,
    backlogChars: 4 * 1_048_576,
    sliceChars: DIRECT_PIECE_CHARS
};

/*
 * A frame is split into pieces below the peer's max-message-size and joined again on arrival (see
 * `splitFrame` and `splitBinaryFrame`). Text pieces, deflated ones among them, wait in a lane in the
 * order they were sent and go while the DataChannel holds no more than `TEXT_LANE_BYTES`; binary
 * pieces (a live frame, a `bytes.read` reply) wait in a lane of their own and go only while no text
 * waits and the DataChannel holds no more than `BINARY_LANE_BYTES`, so a keyframe never sits in front
 * of a reply or terminal output. Every peer joins each kind with an assembler of its own, so they may interleave.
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
    const assembler = new FrameAssembler();
    const deflatedAssembler = new DeflatedFrameAssembler();
    const streamAssembler = new StreamFrameAssembler();
    let reader: ((frame: string) => void) | null = null;
    const waiting: string[] = [];
    let maxChars = UNAUTHENTICATED_FRAME_CHARS;
    let closed = false;
    let compression: DirectCompression | null = null;
    let acceptsDeflated = false;
    let acceptsStream = false;
    let streamDeflater: ZlibStreamDeflater | null = null;
    let streamInflater: ZlibStreamInflater | null = null;
    let incomingBacklog = 0;
    let incomingChain: Promise<void> = Promise.resolve();
    const textLane: Array<{ piece: string | Uint8Array; bytes: number }> = [];
    const lane: Uint8Array[] = [];
    const pendingText: Array<{ data: string; bytes: number; mode: 'plain' | 'stateless' | 'stream' }> = [];
    let preparing = false;
    let pendingBytes = 0;
    let laneBytes = 0;

    const bufferedAmount = (): number => raw.bufferedAmount + laneBytes + pendingBytes;

    raw.bufferedAmountLowThreshold = BINARY_LANE_BYTES;

    const finish = (): void => {
        if (closed) {
            return;
        }
        closed = true;
        reader = null;
        waiting.length = 0;
        pendingText.length = 0;
        textLane.length = 0;
        lane.length = 0;
        pendingBytes = 0;
        laneBytes = 0;
        streamDeflater?.destroy();
        streamDeflater = null;
        streamInflater?.destroy();
        streamInflater = null;
        for (const listener of closeListeners.splice(0)) {
            listener();
        }
    };

    const close = (): void => {
        if (raw.readyState !== 'closed') {
            raw.close();
        }
        finish();
    };

    // Every piece is under the size the peer accepts, so a throw means the channel is going away under us.
    const refused = (e: unknown): void => {
        console.warn('A direct channel refused a frame:', errorText(e));
        close();
    };

    const pump = (): void => {
        try {
            while (!closed && textLane.length > 0 && raw.bufferedAmount <= TEXT_LANE_BYTES) {
                const { piece, bytes } = textLane.shift()!;
                laneBytes -= bytes;
                raw.send(piece);
            }
            while (!closed && textLane.length === 0 && !preparing && pendingText.length === 0 && lane.length > 0 && raw.bufferedAmount <= BINARY_LANE_BYTES) {
                const piece = lane.shift()!;
                laneBytes -= piece.byteLength;
                raw.send(piece);
            }
        } catch (e) {
            refused(e);
        }
    };

    const drained = (): void => {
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

    const queueText = (data: string, bytes: number, deflated: Uint8Array | null): void => {
        if (deflated !== null && deflated.byteLength < bytes) {
            for (const piece of splitDeflatedFrame(deflated)) {
                textLane.push({ piece, bytes: piece.byteLength });
                laneBytes += piece.byteLength;
            }
        } else {
            for (const piece of splitFrame(data)) {
                const pieceBytes = Buffer.byteLength(piece);
                textLane.push({ piece, bytes: pieceBytes });
                laneBytes += pieceBytes;
            }
        }
    };

    const queueStream = (payload: Uint8Array): void => {
        for (const piece of splitStreamFrame(payload)) {
            textLane.push({ piece, bytes: piece.byteLength });
            laneBytes += piece.byteLength;
        }
    };

    const prepareText = (): void => {
        if (closed || preparing) {
            return;
        }

        while (pendingText.length > 0) {
            const frame = pendingText.shift()!;

            if (frame.mode === 'stream') {
                preparing = true;
                const deflater = (streamDeflater ??= new ZlibStreamDeflater());

                void (async () => {
                    const payload = await deflater.deflate(frame.data);

                    if (closed) {
                        return;
                    }

                    pendingBytes -= Math.max(1, frame.bytes);
                    queueStream(payload);
                    preparing = false;
                    prepareText();
                    pump();
                    drained();
                })().catch((e) => {
                    if (!closed) {
                        refused(e);
                    }
                });

                break;
            }

            if (frame.mode === 'stateless') {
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

    const enqueueIncoming = (task: () => Promise<string> | string): void => {
        incomingBacklog += 1;

        incomingChain = incomingChain.then(async () => {
            try {
                if (closed) {
                    return;
                }

                const frame = await task();

                if (!closed) {
                    deliverFrame(frame);
                }
            } catch {
                close();
            } finally {
                incomingBacklog -= 1;
            }
        });
    };

    raw.onState((state) => {
        if (state === 'closed') {
            finish();
        }
    });
    raw.onBufferedAmountLow(() => {
        if (closed) {
            return;
        }

        pump();
        drained();
    });
    raw.onMessage((data) => {
        if (closed) {
            return;
        }

        if (typeof data !== 'string') {
            if (isDeflatedPiece(data)) {
                if (!acceptsDeflated) {
                    close();

                    return;
                }

                const limit = maxChars;
                const maxBytes = limit * 4;
                const result = deflatedAssembler.push(data, maxBytes);

                if (result.kind === 'invalid') {
                    close();

                    return;
                }

                if (result.kind === 'frame') {
                    const compressed = result.frame;
                    enqueueIncoming(() => inflateStateless(compressed, maxBytes, limit));
                }

                return;
            }

            if (isStreamPiece(data)) {
                if (!acceptsStream) {
                    close();

                    return;
                }

                const limit = maxChars;
                const maxBytes = limit * 4;
                const result = streamAssembler.push(data, maxBytes);

                if (result.kind === 'invalid') {
                    close();

                    return;
                }

                if (result.kind === 'frame') {
                    const unpacked = decodeStreamPayload(result.frame);

                    if (unpacked === null || unpacked.rawBytes > maxBytes) {
                        close();

                        return;
                    }

                    const inflater = (streamInflater ??= new ZlibStreamInflater());
                    enqueueIncoming(() => inflater.inflate(unpacked.deflated, unpacked.rawBytes, maxBytes, limit));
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
        enqueueIncoming(() => frame);
    });

    return {
        get label() {
            return raw.label;
        },
        get isOpen() {
            return !closed && raw.readyState === 'open';
        },
        get deflating() {
            return compression !== null;
        },
        get compression() {
            return compression;
        },
        outputShare: DIRECT_OUTPUT_SHARE,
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
        send(data) {
            if (closed || raw.readyState !== 'open') {
                return 0;
            }
            const bytes = typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength;
            const queued = bufferedAmount();
            if (queued + Math.max(1, bytes) > backpressureLimit) {
                console.warn(`A direct channel closed with ${queued} bytes still queued for a client that does not keep up.`);
                close();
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
            let mode: 'plain' | 'stateless' | 'stream' = 'plain';

            if (compression === DIRECT_STREAM_COMPRESSION && bytes > 0) {
                mode = 'stream';
            } else if (compression === DIRECT_COMPRESSION && bytes >= DIRECT_DEFLATE_MIN_BYTES) {
                mode = 'stateless';
            }

            pendingText.push({ data, bytes, mode });
            // Even an empty frame retains a queue entry and eventually emits a framing byte.
            pendingBytes += Math.max(1, bytes);
            prepareText();
            // A throw here means half a frame may be out and the stream after it would not parse, so the channel goes.
            pump();
            return closed ? 0 : bytes;
        },
        deflate(mode: DirectCompression = DIRECT_COMPRESSION) {
            compression = mode;

            if (mode === DIRECT_STREAM_COMPRESSION) {
                acceptsDeflated = true;
                acceptsStream = true;
            }
        },
        acceptDeflated() {
            acceptsDeflated = true;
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
