import { EmptySchema } from '@adecore/agent-contracts/protocol';
import { SignalEnvelopeSchema } from '@ruimte/pulsar';
import { z } from 'zod';
import { ProtocolVersionSchema } from './protocol.ts';

/*
 * The client's wire over a WebRTC DataChannel. Over a socket the client already holds, signals go as
 * `direct.signal` and `direct.signaled`, carrying the Pulsar envelope unchanged, the same shape the broker carries.
 */
export const DirectSignalPayloadSchema = z.object({
    envelope: SignalEnvelopeSchema
});
export type DirectSignalPayload = z.infer<typeof DirectSignalPayloadSchema>;

// What the client names the one channel it opens; the daemon refuses any other.
export const DIRECT_CHANNEL_LABEL = 'ruimte';

/*
 * The first messages on a channel, before a single request is allowed. The channel inherits nothing
 * from the socket that signaled it: over the broker there is no such socket, so the proof has to
 * travel on the channel itself.
 */
export const DirectChallengeFrameSchema = z.object({
    type: z.literal('direct.challenge'),
    // The daemon's wire version, before the client proves anything. Absent from a daemon from before versions.
    protocol: ProtocolVersionSchema.optional(),
    challenge: z.string().min(1).max(256),
    daemon: z.object({
        id: z.string().min(1).max(256),
        publicKey: z.string().min(1).max(256),
        signature: z.string().min(1).max(512)
    }),
    // What the daemon can deflate frames with. Absent from a daemon from before compression.
    compression: z.array(z.string().max(64)).max(16).optional()
});
export type DirectChallengeFrame = z.infer<typeof DirectChallengeFrameSchema>;

export const DirectKeyProofFrameSchema = z.object({
    type: z.literal('direct.key'),
    // The client's wire version; a client from before versions sends none.
    protocol: ProtocolVersionSchema.optional(),
    challenge: z.string().min(1).max(256),
    publicKey: z.string().min(1).max(256),
    signature: z.string().min(1).max(512),
    // The one of the challenge's `compression` the client reads; absent, every frame comes as it is.
    compression: z.string().max(64).optional()
});

// The app on the daemon's own machine holds the local secret instead of a paired key; it proves it without sending it.
export const DirectSecretProofFrameSchema = z.object({
    type: z.literal('direct.secret'),
    protocol: ProtocolVersionSchema.optional(),
    challenge: z.string().min(1).max(256),
    proof: z.string().min(1).max(256),
    compression: z.string().max(64).optional()
});

export type DirectKeyProofFrame = z.infer<typeof DirectKeyProofFrameSchema>;
export type DirectSecretProofFrame = z.infer<typeof DirectSecretProofFrameSchema>;

export const DirectProofFrameSchema = z.discriminatedUnion('type', [DirectKeyProofFrameSchema, DirectSecretProofFrameSchema]);
export type DirectProofFrame = z.infer<typeof DirectProofFrameSchema>;

export const DirectAcceptedFrameSchema = z.object({
    type: z.literal('direct.accepted'),
    // A ticket for the HTTP routes an `<img>` fetches, for a client that signed with a key; null for the local secret.
    ticket: z.string().min(1).nullable(),
    expiresIn: z.number().nullable()
});

export const DirectRefusedFrameSchema = z.object({
    type: z.literal('direct.refused'),
    reason: z.string().max(512),
    // Set when the refusal is about the wire version: the daemon's own, so the client can say which side is behind.
    protocol: ProtocolVersionSchema.optional(),
    // Why, so a dialing machine can tell one that will never have it (`not-paired`) from one worth another try; an open string, absent from a machine older than the field.
    code: z.string().max(64).optional()
});

export type DirectAcceptedFrame = z.infer<typeof DirectAcceptedFrameSchema>;
export type DirectRefusedFrame = z.infer<typeof DirectRefusedFrameSchema>;

export const DirectVerdictFrameSchema = z.discriminatedUnion('type', [DirectAcceptedFrameSchema, DirectRefusedFrameSchema]);

/* Every DTLS fingerprint an SDP announces, normalized, so both peers read the same list out of the same text. */
export function sdpFingerprints(sdp: string): string[] {
    const found = new Set<string>();
    for (const match of sdp.matchAll(/^a=fingerprint:(\S+)\s+([0-9A-Fa-f:]+)\s*$/gm)) {
        found.add(`${match[1]!.toLowerCase()} ${match[2]!.toUpperCase()}`);
    }
    return [...found].sort();
}

/*
 * What ties the handshake to the one DTLS session it runs over: the fingerprints of the offer and of
 * the answer, as each peer applied them. Something in the signaling path that swaps a fingerprint for
 * its own ends up with two DTLS sessions whose peers compute two different bindings, so neither
 * signature below verifies on the other side.
 */
export function channelBinding(offerSdp: string, answerSdp: string): string {
    return JSON.stringify([sdpFingerprints(offerSdp), sdpFingerprints(answerSdp)]);
}

/*
 * A frame past the peer's SCTP max-message-size is refused outright (werift announces 64 KiB, Chromium
 * 256 KiB), so every frame goes in pieces: a mark saying whether more follow, then at most this many
 * UTF-16 code units, at most 48 KiB of UTF-8.
 */
export const DIRECT_PIECE_CHARS = 16_000;

const MORE = '+';
const LAST = '=';

export function splitFrame(data: string, pieceChars: number = DIRECT_PIECE_CHARS): string[] {
    if (data.length <= pieceChars) {
        return [LAST + data];
    }
    const pieces: string[] = [];
    let start = 0;
    while (start < data.length) {
        let end = Math.min(start + pieceChars, data.length);
        // Never between the halves of a surrogate pair: each piece is encoded on its own, and a lone half becomes U+FFFD.
        const code = data.charCodeAt(end - 1);
        if (end < data.length && code >= 0xd800 && code <= 0xdbff) {
            end -= 1;
        }
        pieces.push((end === data.length ? LAST : MORE) + data.slice(start, end));
        start = end;
    }
    return pieces;
}

export type AssembledPiece = { kind: 'frame'; frame: string } | { kind: 'partial' } | { kind: 'invalid' };

/* Joins the pieces of one frame again; a frame past `maxChars` or a piece without its mark is invalid. */
export class FrameAssembler {
    private parts: string[] = [];
    private length = 0;

    push(piece: string, maxChars: number): AssembledPiece {
        const mark = piece[0];
        if (mark !== MORE && mark !== LAST) {
            return { kind: 'invalid' };
        }
        const body = piece.slice(1);
        this.length += body.length;
        if (this.length > maxChars) {
            this.parts = [];
            this.length = 0;
            return { kind: 'invalid' };
        }
        this.parts.push(body);
        if (mark === MORE) {
            return { kind: 'partial' };
        }
        const frame = this.parts.length === 1 ? body : this.parts.join('');
        this.parts = [];
        this.length = 0;
        return { kind: 'frame', frame };
    }
}

/*
 * A binary frame goes in pieces the same way, with its mark in the first byte. The marks are bytes no
 * text piece starts with, so a text piece that arrives as a binary message still reads as text. A
 * piece is at most 64 KiB, the least a peer of ours accepts.
 */
export const DIRECT_BINARY_PIECE_BYTES = 64 * 1024;

const BINARY_MORE = 0x01;
const BINARY_LAST = 0x02;
const DEFLATED_MORE = 0x03;
const DEFLATED_LAST = 0x04;
const STREAM_MORE = 0x05;
const STREAM_LAST = 0x06;

export function isBinaryPiece(piece: Uint8Array): boolean {
    return piece[0] === BINARY_MORE || piece[0] === BINARY_LAST;
}

export function splitBinaryFrame(data: Uint8Array, pieceBytes: number = DIRECT_BINARY_PIECE_BYTES): Uint8Array<ArrayBuffer>[] {
    return splitMarked(data, pieceBytes, BINARY_MORE, BINARY_LAST);
}

/*
 * A text frame deflated (raw DEFLATE, RFC 1951) goes in binary pieces with marks of its own, so it
 * never joins a binary frame; inflated, it is read as the text frame it was. On a channel whose
 * proof chose `DIRECT_COMPRESSION`, the daemon deflates outbound frames from after its verdict.
 * On `DIRECT_STREAM_COMPRESSION`, both sides also accept inbound deflated pieces and streaming
 * `Z_SYNC_FLUSH` frames (`0x05`/`0x06`) that share a 32 KiB sliding window across frames.
 */
export const DIRECT_COMPRESSION = 'deflate-raw';
export const DIRECT_STREAM_COMPRESSION = 'deflate-raw-stream';
export const DIRECT_COMPRESSION_OFFERED = [DIRECT_STREAM_COMPRESSION, DIRECT_COMPRESSION] as const;
export type DirectCompression = (typeof DIRECT_COMPRESSION_OFFERED)[number];

// Below this a stateless frame goes as text: deflate barely shrinks it and the pieces cost more than they save.
export const DIRECT_DEFLATE_MIN_BYTES = 1024;

// Below this a client -> daemon stateless frame goes as text; lower than the daemon threshold so saves and writes shrink.
export const DIRECT_CLIENT_DEFLATE_MIN_BYTES = 256;

export function isDeflatedPiece(piece: Uint8Array): boolean {
    return piece[0] === DEFLATED_MORE || piece[0] === DEFLATED_LAST;
}

export function splitDeflatedFrame(data: Uint8Array, pieceBytes: number = DIRECT_BINARY_PIECE_BYTES): Uint8Array<ArrayBuffer>[] {
    return splitMarked(data, pieceBytes, DEFLATED_MORE, DEFLATED_LAST);
}

export function isStreamPiece(piece: Uint8Array): boolean {
    return piece[0] === STREAM_MORE || piece[0] === STREAM_LAST;
}

export function splitStreamFrame(data: Uint8Array, pieceBytes: number = DIRECT_BINARY_PIECE_BYTES): Uint8Array<ArrayBuffer>[] {
    return splitMarked(data, pieceBytes, STREAM_MORE, STREAM_LAST);
}

// Every `Z_SYNC_FLUSH` block ends with this 4-byte empty stored-block trailer (RFC 7692 §7.2.1).
const SYNC_FLUSH_TAIL = new Uint8Array([0x00, 0x00, 0xff, 0xff]);
const MAX_STREAM_RAW_BYTES = 0x7fff_ffff;

/*
 * Packs one `Z_SYNC_FLUSH`-terminated deflate chunk with its uncompressed UTF-8 byte length as an
 * unsigned LEB128 varint and strips the trailing `00 00 ff ff` sync-flush marker.
 */
export function encodeStreamPayload(flushed: Uint8Array, rawBytes: number): Uint8Array<ArrayBuffer> {
    if (!Number.isInteger(rawBytes) || rawBytes < 0 || rawBytes > MAX_STREAM_RAW_BYTES) {
        throw new RangeError(`Stream raw byte length out of range: ${rawBytes}`);
    }

    if (
        flushed.byteLength < SYNC_FLUSH_TAIL.byteLength ||
        flushed[flushed.byteLength - 4] !== 0x00 ||
        flushed[flushed.byteLength - 3] !== 0x00 ||
        flushed[flushed.byteLength - 2] !== 0xff ||
        flushed[flushed.byteLength - 1] !== 0xff
    ) {
        throw new Error('Expected a Z_SYNC_FLUSH-terminated deflate chunk');
    }

    const body = flushed.subarray(0, flushed.byteLength - SYNC_FLUSH_TAIL.byteLength);
    const header: number[] = [];
    let value = rawBytes;

    do {
        let byte = value & 0x7f;
        value >>>= 7;

        if (value !== 0) {
            byte |= 0x80;
        }

        header.push(byte);
    } while (value !== 0);

    const out = new Uint8Array(header.length + body.byteLength);
    out.set(header, 0);
    out.set(body, header.length);

    return out;
}

/*
 * Unpacks a stream frame payload into its declared uncompressed byte length and the raw deflate
 * bytes with the `00 00 ff ff` sync-flush trailer restored; null when the header is malformed.
 */
export function decodeStreamPayload(payload: Uint8Array): { rawBytes: number; deflated: Uint8Array<ArrayBuffer> } | null {
    let rawBytes = 0;
    let shift = 0;
    let offset = 0;

    while (offset < payload.byteLength && offset < 5) {
        const byte = payload[offset]!;
        offset += 1;

        if (offset === 5 && (byte & 0xf8) !== 0) {
            return null;
        }

        rawBytes += (byte & 0x7f) * 2 ** shift;

        if ((byte & 0x80) === 0) {
            const body = payload.subarray(offset);

            if (rawBytes > MAX_STREAM_RAW_BYTES || body.byteLength === 0) {
                return null;
            }

            const deflated = new Uint8Array(body.byteLength + SYNC_FLUSH_TAIL.byteLength);
            deflated.set(body, 0);
            deflated.set(SYNC_FLUSH_TAIL, body.byteLength);

            return { rawBytes, deflated };
        }

        shift += 7;
    }

    return null;
}

function splitMarked(data: Uint8Array, pieceBytes: number, more: number, last: number): Uint8Array<ArrayBuffer>[] {
    const bodyBytes = pieceBytes - 1;
    const pieces: Uint8Array<ArrayBuffer>[] = [];
    let start = 0;
    do {
        const end = Math.min(start + bodyBytes, data.byteLength);
        const piece = new Uint8Array(1 + end - start);
        piece[0] = end === data.byteLength ? last : more;
        piece.set(data.subarray(start, end), 1);
        pieces.push(piece);
        start = end;
    } while (start < data.byteLength);
    return pieces;
}

export type AssembledBinaryPiece = { kind: 'frame'; frame: Uint8Array<ArrayBuffer> } | { kind: 'partial' } | { kind: 'invalid' };

/* Joins the pieces of one marked frame again; a frame past `maxBytes` or a piece without its mark is invalid. */
class MarkedFrameAssembler {
    private parts: Uint8Array[] = [];
    private length = 0;
    private readonly more: number;
    private readonly last: number;

    constructor(more: number, last: number) {
        this.more = more;
        this.last = last;
    }

    push(piece: Uint8Array, maxBytes: number): AssembledBinaryPiece {
        if (piece[0] !== this.more && piece[0] !== this.last) {
            return { kind: 'invalid' };
        }
        const body = piece.subarray(1);
        this.length += body.byteLength;
        if (this.length > maxBytes) {
            this.parts = [];
            this.length = 0;
            return { kind: 'invalid' };
        }
        this.parts.push(body);
        if (piece[0] === this.more) {
            return { kind: 'partial' };
        }
        const frame = new Uint8Array(this.length);
        let offset = 0;
        for (const part of this.parts) {
            frame.set(part, offset);
            offset += part.byteLength;
        }
        this.parts = [];
        this.length = 0;
        return { kind: 'frame', frame };
    }
}

export class BinaryFrameAssembler extends MarkedFrameAssembler {
    constructor() {
        super(BINARY_MORE, BINARY_LAST);
    }
}

/* Joins a deflated frame's pieces; the frame it hands back is still deflated. */
export class DeflatedFrameAssembler extends MarkedFrameAssembler {
    constructor() {
        super(DEFLATED_MORE, DEFLATED_LAST);
    }
}

/* Joins a stream-deflated frame's pieces; the frame it hands back still carries its length prefix and compressed bytes. */
export class StreamFrameAssembler extends MarkedFrameAssembler {
    constructor() {
        super(STREAM_MORE, STREAM_LAST);
    }
}

export const DIRECT_REQUEST_SCHEMAS = {
    'direct.signal': { payload: DirectSignalPayloadSchema, result: EmptySchema }
} as const;

export const DIRECT_EVENT_SCHEMAS = {
    'direct.signaled': DirectSignalPayloadSchema
} as const;
