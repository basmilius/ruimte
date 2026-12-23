import { expect, test } from 'bun:test';
import { base64Of, bytesOfBase64 } from './base64.ts';

const VECTORS: [number[], string][] = [
    [[], ''],
    [[102], 'Zg=='],
    [[102, 111], 'Zm8='],
    [[102, 111, 111], 'Zm9v'],
    [[0, 255, 128], 'AP+A']
];

test('encodes RFC 4648 padding and binary subarrays with both native and fallback encoders', () => {
    for (const [input, expected] of VECTORS) {
        const storage = new Uint8Array([42, ...input, 42]);
        const bytes = storage.subarray(1, storage.length - 1);

        expect(base64Of(bytes)).toBe(expected);
        Object.defineProperty(bytes, 'toBase64', { value: undefined });
        expect(base64Of(bytes)).toBe(expected);
    }
});

test('decodes the same text and refuses what is no base64 with both native and fallback decoders', () => {
    const native = Object.getOwnPropertyDescriptor(Uint8Array, 'fromBase64')!;
    const holds = (): void => {
        for (const [expected, text] of VECTORS) {
            expect([...bytesOfBase64(text)]).toEqual(expected);
        }

        expect(() => bytesOfBase64('no base64!')).toThrow();
    };

    holds();

    try {
        Object.defineProperty(Uint8Array, 'fromBase64', { ...native, value: undefined });
        holds();
    } finally {
        Object.defineProperty(Uint8Array, 'fromBase64', native);
    }
});
