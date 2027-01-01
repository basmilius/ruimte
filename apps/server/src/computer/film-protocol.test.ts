import { describe, expect, test } from 'bun:test';
import { encodeLiveStreamFrame } from '@ruimte/contracts';
import { filmMessage } from './computer-test-helpers.ts';
import { FILM_MAGIC, FilmDecoder, type FilmMessage } from './film-protocol.ts';

const DELTA = new Uint8Array([0, 0, 0, 1, 0x41, 7]);

describe('the bytes of a film', () => {
    test('read the same in pieces of any size, past heartbeats and kinds of a newer helper', () => {
        const view = { state: 'live', width: 640, height: 480, scale: 1, still: true } as const;
        const bytes = Buffer.concat([
            FILM_MAGIC,
            filmMessage(1, new TextEncoder().encode(JSON.stringify(view))),
            filmMessage(3, new Uint8Array()),
            filmMessage(9, new Uint8Array([1, 2, 3])),
            filmMessage(2, encodeLiveStreamFrame({ sequence: 5, width: 640, height: 480, data: DELTA }))
        ]);

        for (const size of [1, 7, bytes.byteLength]) {
            const decoder = new FilmDecoder();
            const messages: FilmMessage[] = [];

            for (let i = 0; i < bytes.byteLength; i += size) {
                messages.push(...decoder.push(bytes.subarray(i, i + size)));
            }

            expect(messages).toEqual([
                { type: 'view', view },
                { type: 'frame', frame: { sequence: 5, width: 640, height: 480, data: DELTA, format: 'h264', keyFrame: false } }
            ]);
        }
    });

    test('a refusal is no film', () => {
        const decoder = new FilmDecoder();
        const refusal = '{"ok":false,"error":"unknown command"}';
        expect(decoder.push(new TextEncoder().encode(refusal))).toEqual([]);
        expect(decoder.started).toBe(false);
        expect(decoder.refusal).toBe(refusal);
    });
});
