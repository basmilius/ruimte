import { describe, expect, test } from 'bun:test';
import { BYTES_CHUNK_MAX, BYTES_REPLY_KIND, BytesReadPayloadSchema, decodeBytesReply, encodeBytesReply, encodeHeadedFrame } from './bytes.ts';
import { BUNDLE_PUT_REQUEST_KIND, decodeBundlePutRequest, encodeBundlePutRequest } from './git.ts';
import {
    PEER_ARTIFACT_PIECE_BYTES,
    PEER_PIECE_REPLY_KIND,
    PeerArtifactReadPayloadSchema,
    PeerBundleReadPayloadSchema,
    decodePeerPieceReply,
    encodePeerPieceReply
} from './peer.ts';

const header = { mime: 'video/mp4', size: 1000, version: '1700000000000-1000', offset: 256 };

describe('binary bytes replies', () => {
    test('a reply comes back with its id, header and bytes', () => {
        const bytes = new Uint8Array([0, 1, 2, 255, 254]);
        const reply = decodeBytesReply(encodeBytesReply('7', header, bytes));
        expect(reply).toEqual({ id: '7', result: header, bytes });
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

    test('refuses another kind, a header past the end and a header that is not a piece', () => {
        const frame = encodeBytesReply('1', header, new Uint8Array([1]));
        expect(decodeBytesReply(Uint8Array.of(BYTES_REPLY_KIND + 1, ...frame.subarray(1)))).toBeNull();
        expect(decodeBytesReply(frame.subarray(0, 12))).toBeNull();
        const head = new TextEncoder().encode(JSON.stringify({ id: '1', result: { mime: 'video/mp4' } }));
        const bad = new Uint8Array(5 + head.byteLength);
        bad[0] = BYTES_REPLY_KIND;
        new DataView(bad.buffer).setUint32(1, head.byteLength);
        bad.set(head, 5);
        expect(decodeBytesReply(bad)).toBeNull();
    });

    test('a payload from a client that knows nothing of binary replies still parses', () => {
        expect(BytesReadPayloadSchema.parse({ resource: { kind: 'file', path: 'a.mp4' }, offset: 0, length: 10 }).binary).toBeUndefined();
    });
});

describe('binary peer piece replies', () => {
    test('round-trips a 256 KiB chunk with at least 25% smaller wire size than base64 JSON', () => {
        const bytes = Uint8Array.from({ length: PEER_ARTIFACT_PIECE_BYTES }, (_, i) => (i * 31) & 0xff);
        const binary = encodePeerPieceReply('d1', { size: 1024 * 1024, offset: PEER_ARTIFACT_PIECE_BYTES }, bytes);
        const json = new TextEncoder().encode(
            JSON.stringify({
                id: 'd1',
                ok: true,
                result: { size: 1024 * 1024, offset: PEER_ARTIFACT_PIECE_BYTES, data: Buffer.from(bytes).toString('base64') }
            })
        );

        expect(binary.byteLength).toBeLessThan(PEER_ARTIFACT_PIECE_BYTES + 128);
        expect(binary.byteLength / json.byteLength).toBeLessThan(0.751);

        const decoded = decodePeerPieceReply(binary);

        expect(decoded).toEqual({ id: 'd1', result: { size: 1024 * 1024, offset: PEER_ARTIFACT_PIECE_BYTES }, bytes });
    });

    test('strips extra keys from the header and refuses wrong kind, truncated, malformed or oversized frames', () => {
        const withExtra = encodeHeadedFrame(PEER_PIECE_REPLY_KIND, { id: 'd2', result: { size: 4, offset: 0, extra: 'drop' } }, new Uint8Array([1, 2]));
        const decoded = decodePeerPieceReply(withExtra);

        expect(decoded).toEqual({ id: 'd2', result: { size: 4, offset: 0 }, bytes: new Uint8Array([1, 2]) });
        expect(Object.keys(decoded!.result)).toEqual(['size', 'offset']);

        expect(decodePeerPieceReply(Uint8Array.of(BYTES_REPLY_KIND, ...withExtra.subarray(1)))).toBeNull();
        expect(decodePeerPieceReply(withExtra.subarray(0, 8))).toBeNull();
        expect(decodePeerPieceReply(encodeHeadedFrame(PEER_PIECE_REPLY_KIND, { id: 'd2', result: { size: -1, offset: 0 } }, new Uint8Array()))).toBeNull();
        expect(decodePeerPieceReply(encodePeerPieceReply('d3', { size: 300_000, offset: 0 }, new Uint8Array(PEER_ARTIFACT_PIECE_BYTES + 1)))).toBeNull();
    });

    test('payloads from older peers without binary still parse', () => {
        expect(PeerBundleReadPayloadSchema.parse({ bundleId: 'b1', offset: 0, length: 16 }).binary).toBeUndefined();
        expect(
            PeerArtifactReadPayloadSchema.parse({ projectId: 'p1', artifactId: 'a1', versionId: 'v1', file: 0, offset: 0, length: 16 }).binary
        ).toBeUndefined();
    });
});

describe('binary bundle-put requests', () => {
    test('round-trips a 256 KiB chunk with at least 25% smaller wire size than base64 JSON', () => {
        const bytes = Uint8Array.from({ length: BYTES_CHUNK_MAX }, (_, i) => (i * 17) & 0xff);
        const binary = encodeBundlePutRequest('r9', 'git.bundlePut', { bundleId: 'bundle-123', offset: 0, total: bytes.byteLength }, bytes);
        const json = new TextEncoder().encode(
            JSON.stringify({
                id: 'r9',
                type: 'git.bundlePut',
                payload: { bundleId: 'bundle-123', offset: 0, total: bytes.byteLength, data: Buffer.from(bytes).toString('base64') }
            })
        );

        expect(binary.byteLength).toBeLessThan(BYTES_CHUNK_MAX + 128);
        expect(binary.byteLength / json.byteLength).toBeLessThan(0.751);

        const decoded = decodeBundlePutRequest(binary);

        expect(decoded).toEqual({
            id: 'r9',
            type: 'git.bundlePut',
            payload: { bundleId: 'bundle-123', offset: 0, total: bytes.byteLength },
            bytes
        });
    });

    test('refuses unknown request types, extra payload keys, truncated or oversized frames', () => {
        const withExtra = encodeHeadedFrame(
            BUNDLE_PUT_REQUEST_KIND,
            { id: 'r1', type: 'peer.bundlePut', payload: { bundleId: 'bundle-1', offset: 0, sneaky: true } },
            new Uint8Array([9])
        );
        const decoded = decodeBundlePutRequest(withExtra);

        expect(decoded).toEqual({ id: 'r1', type: 'peer.bundlePut', payload: { bundleId: 'bundle-1', offset: 0 }, bytes: new Uint8Array([9]) });
        expect(Object.keys(decoded!.payload)).toEqual(['bundleId', 'offset']);

        expect(
            decodeBundlePutRequest(
                encodeHeadedFrame(BUNDLE_PUT_REQUEST_KIND, { id: 'r2', type: 'fs.write', payload: { bundleId: 'b1', offset: 0 } }, new Uint8Array())
            )
        ).toBeNull();
        expect(decodeBundlePutRequest(withExtra.subarray(0, 6))).toBeNull();
        expect(
            decodeBundlePutRequest(encodeBundlePutRequest('r3', 'git.bundlePut', { bundleId: 'b1', offset: 0 }, new Uint8Array(BYTES_CHUNK_MAX + 1)))
        ).toBeNull();
    });
});
