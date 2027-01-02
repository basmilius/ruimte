import { h264KeyFrame, LIVE_STREAM_FRAME_HEADER_BYTES, readLiveStreamFrameHeader, type LiveStreamFrame } from '@ruimte/contracts';
import { FilmViewSchema, type FilmView } from './helper-protocol.ts';

/*
 * A film on the helper's socket (`FilmWire.swift`): the magic, then messages of a kind, a big-endian
 * length and a payload. A refusal is JSON instead, which its first byte tells.
 */
export const FILM_MAGIC = new Uint8Array([0x52, 0x43, 0x55, 0x46, 0x01, 0x00, 0x00, 0x00]);
const HEADER_BYTES = 5;
const MAX_MESSAGE_BYTES = 9 * 1024 * 1024;

const FilmKind = { view: 1, frame: 2, alive: 3 } as const;

export type FilmMessage = { type: 'view'; view: FilmView } | { type: 'frame'; frame: LiveStreamFrame };

const textDecoder = new TextDecoder();

export class FilmDecoder {
    private buffer: Uint8Array = new Uint8Array();
    /* Whether the helper films; false until its first bytes said so. */
    started = false;

    /* A refusal's JSON, once the helper closed without filming. */
    get refusal(): string {
        return textDecoder.decode(this.buffer);
    }

    push(chunk: Uint8Array): FilmMessage[] {
        this.buffer = this.buffer.byteLength === 0 ? chunk : Buffer.concat([this.buffer, chunk]);

        if (!this.started) {
            if (this.buffer.byteLength < FILM_MAGIC.byteLength || Buffer.compare(this.buffer.subarray(0, FILM_MAGIC.byteLength), FILM_MAGIC) !== 0) {
                return [];
            }

            this.started = true;
            this.buffer = this.buffer.subarray(FILM_MAGIC.byteLength);
        }

        const messages: FilmMessage[] = [];

        while (this.buffer.byteLength >= HEADER_BYTES) {
            const header = new DataView(this.buffer.buffer, this.buffer.byteOffset, HEADER_BYTES);
            const length = header.getUint32(1);

            if (length > MAX_MESSAGE_BYTES) {
                throw new Error('The computer use helper sent a film message that is too large');
            }

            if (this.buffer.byteLength < HEADER_BYTES + length) {
                break;
            }

            const message = decodeMessage(header.getUint8(0), this.buffer.subarray(HEADER_BYTES, HEADER_BYTES + length));
            this.buffer = this.buffer.subarray(HEADER_BYTES + length);

            if (message !== null) {
                messages.push(message);
            }
        }

        return messages;
    }
}

/* Null for a heartbeat and for a kind a newer helper sends. */
function decodeMessage(kind: number, payload: Uint8Array): FilmMessage | null {
    if (kind === FilmKind.view) {
        return { type: 'view', view: FilmViewSchema.parse(JSON.parse(textDecoder.decode(payload))) };
    }

    if (kind !== FilmKind.frame) {
        return null;
    }

    const { length, sequence, width, height } = readLiveStreamFrameHeader(payload);
    const data = payload.slice(LIVE_STREAM_FRAME_HEADER_BYTES, LIVE_STREAM_FRAME_HEADER_BYTES + length);

    return { type: 'frame', frame: { sequence, width, height, data, format: 'h264', keyFrame: h264KeyFrame(data) } };
}
