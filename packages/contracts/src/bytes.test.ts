import { describe, expect, test } from 'bun:test';
import { BYTES_COMPRESS_MIN_BYTES, BYTES_REPLY_KIND, BytesReadPayloadSchema, decodeBytesReply, encodeBytesReply, isCompressibleMime } from './bytes.ts';

const header = { mime: 'video/mp4', size: 1000, version: '1700000000000-1000', offset: 256 };

describe('binary bytes replies', () => {
    test('a reply comes back with its id, header and bytes', () => {
        const bytes = new Uint8Array([0, 1, 2, 255, 254]);
        const reply = decodeBytesReply(encodeBytesReply('7', header, bytes));
        expect(reply).toEqual({ id: '7', result: header, bytes });
    });

    test('a compressed reply preserves its encoding in the binary header', () => {
        const bytes = new Uint8Array([10, 20, 30]);
        const compressedHeader = { ...header, mime: 'text/html; charset=utf-8', encoding: 'deflate-raw' as const };
        const reply = decodeBytesReply(encodeBytesReply('11', compressedHeader, bytes));

        expect(reply).toEqual({ id: '11', result: compressedHeader, bytes });
    });

    test('an empty piece at the end of a file is a reply too', () => {
        expect(decodeBytesReply(encodeBytesReply('8', { ...header, offset: 1000 }, new Uint8Array()))?.bytes.byteLength).toBe(0);
    });

    test('reads a reply that sits inside a larger buffer', () => {
        const frame = encodeBytesReply('9', header, new Uint8Array([4, 5, 6]));
        const larger = new Uint8Array(frame.byteLength + 10);
        larger.set(frame, 10);
        expect(decodeBytesReply(larger.subarray(10))?.bytes).toEqual(new Uint8Array([4, 5, 6]));
    });

    test('refuses another kind, a header past the end, an unknown encoding and a header that is not a piece', () => {
        const frame = encodeBytesReply('1', header, new Uint8Array([1]));
        expect(decodeBytesReply(Uint8Array.of(BYTES_REPLY_KIND + 1, ...frame.subarray(1)))).toBeNull();
        expect(decodeBytesReply(frame.subarray(0, 12))).toBeNull();
        const head = new TextEncoder().encode(JSON.stringify({ id: '1', result: { mime: 'video/mp4' } }));
        const bad = new Uint8Array(5 + head.byteLength);
        bad[0] = BYTES_REPLY_KIND;
        new DataView(bad.buffer).setUint32(1, head.byteLength);
        bad.set(head, 5);
        expect(decodeBytesReply(bad)).toBeNull();

        const badEncoding = encodeBytesReply('2', { ...header, encoding: 'gzip' as never }, new Uint8Array([1]));
        expect(decodeBytesReply(badEncoding)).toBeNull();
    });

    test('a payload from a client that knows nothing of binary replies or compression still parses', () => {
        const parsed = BytesReadPayloadSchema.parse({ resource: { kind: 'file', path: 'a.mp4' }, offset: 0, length: 10 });

        expect(parsed.binary).toBeUndefined();
        expect(parsed.acceptEncoding).toBeUndefined();
        expect(
            BytesReadPayloadSchema.parse({ resource: { kind: 'file', path: 'a.mp4' }, offset: 0, length: 10, binary: true, acceptEncoding: 'deflate-raw' })
                .acceptEncoding
        ).toBe('deflate-raw');
        expect(BytesReadPayloadSchema.safeParse({ resource: { kind: 'file', path: 'a.mp4' }, offset: 0, length: 10, acceptEncoding: 'gzip' }).success).toBe(
            false
        );
    });
});

describe('isCompressibleMime', () => {
    test('keeps the minimum compression threshold at 512 bytes', () => {
        expect(BYTES_COMPRESS_MIN_BYTES).toBe(512);
    });

    test.each([
        'text/plain',
        'text/plain; charset=utf-8',
        'text/html',
        'text/html; charset=utf-8',
        'TEXT/CSS; charset=UTF-8',
        'text/markdown',
        'image/svg+xml',
        'image/svg+xml; charset=utf-8',
        'application/json',
        'application/json; charset=utf-8',
        'application/javascript',
        'application/ecmascript',
        'application/xml',
        'application/xhtml+xml',
        'application/sql',
        'application/graphql',
        'application/x-yaml',
        'application/toml',
        'application/ld+json',
        'application/problem+json',
        'application/rss+xml',
        'model/gltf+json'
    ])('treats %s as compressible', (mime) => {
        expect(isCompressibleMime(mime)).toBe(true);
    });

    test.each([
        'image/png',
        'image/jpeg',
        'image/webp',
        'image/avif',
        'image/gif',
        'video/mp4',
        'video/webm',
        'audio/mpeg',
        'audio/ogg',
        'application/pdf',
        'application/zip',
        'application/gzip',
        'application/octet-stream',
        'application/x-git-bundle',
        'model/gltf-binary',
        'model/vnd.usdz+zip',
        '',
        '   ',
        'text/',
        '/json',
        'plain'
    ])('does not compress %s', (mime) => {
        expect(isCompressibleMime(mime)).toBe(false);
    });
});
