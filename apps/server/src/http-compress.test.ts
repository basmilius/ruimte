import { describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { bytesResponse } from './bytes/byte-route.ts';
import { compressResponse, isCompressibleContentType, negotiateEncoding, type ContentEncoding } from './http-compress.ts';

function decompress(encoding: ContentEncoding, bytes: Uint8Array): string {
    const out = encoding === 'br' ? brotliDecompressSync(bytes) : encoding === 'gzip' ? gunzipSync(bytes) : inflateSync(bytes);

    return new TextDecoder().decode(out);
}

const SAMPLE_JSON = JSON.stringify({
    tools: Array.from({ length: 12 }, (_unused, index) => ({
        name: `canvas_tool_${index}`,
        description: 'Inspects or updates a node on the workspace canvas with typed validation.',
        inputSchema: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' } } }
    }))
});

const SAMPLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">${'<path d="M10 10 L118 10 L118 118 L10 118 Z" fill="none" stroke="#111"/>'.repeat(20)}</svg>`;

describe('negotiateEncoding', () => {
    test.each([
        [null, null],
        ['', null],
        ['   ', null],
        ['identity', null],
        ['br', 'br'],
        ['gzip, deflate, br', 'br'],
        ['gzip, deflate', 'gzip'],
        ['deflate', 'deflate'],
        ['x-gzip', 'gzip'],
        ['BR, GZIP', 'br'],
        ['br;q=0, gzip;q=0.8', 'gzip'],
        ['br;q=0.4, gzip;q=0.9', 'gzip'],
        ['br;q=0.8, gzip;q=0.8', 'br'],
        ['br;q=0, gzip;q=0, deflate;q=0', null],
        ['br;q=0, *;q=0.5', 'gzip'],
        ['br;q=0, gzip;q=0, *;q=0.5', 'deflate'],
        ['*', 'br'],
        ['*;q=0', null],
        ['gzip;q=0.5, identity;q=0.9', null],
        ['gzip;q=0.5, identity;q=0.5', 'gzip'],
        ['br;q=bogus, gzip', 'gzip']
    ] as const)('negotiates %p -> %p', (header, expected) => {
        expect(negotiateEncoding(header)).toBe(expected);
    });
});

describe('isCompressibleContentType', () => {
    test.each([
        ['text/plain', true],
        ['text/plain; charset=utf-8', true],
        ['text/html; charset=utf-8', true],
        ['text/css', true],
        ['application/json', true],
        ['application/json; charset=utf-8', true],
        ['image/svg+xml', true],
        ['application/javascript', true],
        ['application/xml', true],
        ['application/problem+json', true],
        ['application/xhtml+xml', true],
        [null, false],
        ['', false],
        ['text/event-stream', false],
        ['text/event-stream; charset=utf-8', false],
        ['image/png', false],
        ['image/jpeg', false],
        ['image/webp', false],
        ['image/avif', false],
        ['image/gif', false],
        ['video/mp4', false],
        ['audio/mpeg', false],
        ['application/pdf', false],
        ['application/zip', false],
        ['application/octet-stream', false]
    ] as const)('classifies %p as %p', (contentType, expected) => {
        expect(isCompressibleContentType(contentType)).toBe(expected);
    });
});

describe('compressResponse', () => {
    test.each([
        ['br', 'gzip, deflate, br', 'GET'],
        ['gzip', 'gzip, deflate', 'GET'],
        ['deflate', 'deflate', 'POST']
    ] as const)('compresses 200 %s responses and updates headers for %s', async (encoding, acceptEncoding, method) => {
        const request = new Request('http://127.0.0.1:4210/mcp', { method, headers: { 'accept-encoding': acceptEncoding } });
        const original = new Response(SAMPLE_JSON, {
            headers: {
                'content-type': 'application/json; charset=utf-8',
                'content-length': String(Buffer.byteLength(SAMPLE_JSON))
            }
        });
        const response = await compressResponse(request, original);
        const wire = new Uint8Array(await response.arrayBuffer());

        expect(response.status).toBe(200);
        expect(response.headers.get('content-encoding')).toBe(encoding);
        expect(response.headers.get('content-length')).toBe(String(wire.byteLength));
        expect(response.headers.get('vary')).toBe('accept-encoding');
        expect(wire.byteLength).toBeLessThan(Buffer.byteLength(SAMPLE_JSON));
        expect(decompress(encoding, wire)).toBe(SAMPLE_JSON);
    });

    test('merges Vary without losing origin or duplicating accept-encoding', async () => {
        const request = new Request('http://127.0.0.1:4210/machine/status', { headers: { 'accept-encoding': 'br' } });
        const withOrigin = await compressResponse(request, new Response(SAMPLE_JSON, { headers: { 'content-type': 'application/json', vary: 'origin' } }));
        const alreadyVaried = await compressResponse(
            request,
            new Response(SAMPLE_JSON, { headers: { 'content-type': 'application/json', vary: 'Origin, Accept-Encoding' } })
        );
        const wildcard = await compressResponse(request, new Response(SAMPLE_JSON, { headers: { 'content-type': 'application/json', vary: '*' } }));

        expect(withOrigin.headers.get('vary')).toBe('origin, accept-encoding');
        expect(alreadyVaried.headers.get('vary')).toBe('Origin, Accept-Encoding');
        expect(wildcard.headers.get('vary')).toBe('*');
    });

    test('compresses SVG bytesResponse while preserving immutable caching, CSP, Vary and Range safety', async () => {
        const blob = new Blob([SAMPLE_SVG]);
        const svgResponse = bytesResponse({ mime: 'image/svg+xml', size: blob.size, body: blob }, { inline: true, range: null });
        const compressed = await compressResponse(
            new Request('http://127.0.0.1:4210/projects/p1/icon', { headers: { 'accept-encoding': 'br, gzip' } }),
            svgResponse
        );
        const wire = new Uint8Array(await compressed.arrayBuffer());

        expect(compressed.status).toBe(200);
        expect(compressed.headers.get('content-encoding')).toBe('br');
        expect(compressed.headers.get('cache-control')).toContain('immutable');
        expect(compressed.headers.get('content-security-policy')).toBe("default-src 'none'; style-src 'unsafe-inline'");
        expect(compressed.headers.get('x-content-type-options')).toBe('nosniff');
        expect(compressed.headers.get('accept-ranges')).toBe('bytes');
        expect(compressed.headers.get('vary')).toBe('origin, accept-encoding');
        expect(decompress('br', wire)).toBe(SAMPLE_SVG);

        // 206 Range and HEAD responses on the same file must never be compressed.
        const ranged = bytesResponse({ mime: 'image/svg+xml', size: blob.size, body: blob }, { inline: true, range: { start: 0, end: 600 } });
        const rangedAfter = await compressResponse(
            new Request('http://127.0.0.1:4210/fs/file', { headers: { 'accept-encoding': 'br', range: 'bytes=0-600' } }),
            ranged
        );

        expect(rangedAfter.status).toBe(206);
        expect(rangedAfter.headers.get('content-encoding')).toBeNull();
        expect(rangedAfter.headers.get('content-range')).toBe(`bytes 0-600/${blob.size}`);
        expect(rangedAfter.headers.get('content-length')).toBe('601');

        const head = bytesResponse({ mime: 'image/svg+xml', size: blob.size, body: blob }, { inline: true, range: null });
        const headAfter = await compressResponse(new Request('http://127.0.0.1:4210/fs/file', { method: 'HEAD', headers: { 'accept-encoding': 'br' } }), head);

        expect(headAfter).toBe(head);
        expect(headAfter.headers.get('content-encoding')).toBeNull();
    });

    test('skips ineligible methods, statuses, pre-encoded, SSE, binary and no-transform responses', async () => {
        const brHeaders = { 'accept-encoding': 'br, gzip' };
        const cases = [
            new Request('http://127.0.0.1:4210/test', { method: 'HEAD', headers: brHeaders }),
            new Request('http://127.0.0.1:4210/test', { method: 'DELETE', headers: brHeaders }),
            new Request('http://127.0.0.1:4210/test')
        ];

        for (const request of cases) {
            const original = new Response(SAMPLE_JSON, { headers: { 'content-type': 'application/json' } });

            expect(await compressResponse(request, original)).toBe(original);
        }

        const get = new Request('http://127.0.0.1:4210/test', { headers: brHeaders });
        const skipped = [
            new Response(null, { status: 204 }),
            new Response(null, { status: 304 }),
            new Response(SAMPLE_JSON, { status: 202, headers: { 'content-type': 'application/json' } }),
            new Response(SAMPLE_JSON, { status: 500, headers: { 'content-type': 'application/json' } }),
            new Response(SAMPLE_JSON, { headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' } }),
            new Response(SAMPLE_JSON, { headers: { 'content-type': 'application/json', 'cache-control': 'no-transform' } }),
            new Response(SAMPLE_JSON, { headers: { 'content-type': 'text/event-stream' } }),
            new Response(new Uint8Array(2048), { headers: { 'content-type': 'image/png' } }),
            new Response(new Uint8Array(2048), { headers: { 'content-type': 'application/pdf' } }),
            new Response(new Uint8Array(2048), { headers: { 'content-type': 'application/octet-stream' } })
        ];

        for (const original of skipped) {
            const expectedEncoding = original.headers.get('content-encoding');
            const result = await compressResponse(get, original);

            expect(result).toBe(original);
            expect(result.headers.get('content-encoding')).toBe(expectedEncoding);
        }
    });

    test('leaves bodies below 512 bytes and incompressible bodies uncompressed and still readable', async () => {
        const request = new Request('http://127.0.0.1:4210/test', { headers: { 'accept-encoding': 'br' } });
        const tiny = 'a'.repeat(511);

        const declaredTiny = new Response(tiny, { headers: { 'content-type': 'text/plain', 'content-length': '511' } });
        const declaredResult = await compressResponse(request, declaredTiny);

        expect(declaredResult).toBe(declaredTiny);
        expect(await declaredResult.text()).toBe(tiny);

        const undeclaredTiny = new Response(tiny, { headers: { 'content-type': 'text/plain' } });
        const undeclaredResult = await compressResponse(request, undeclaredTiny);

        expect(undeclaredResult.headers.get('content-encoding')).toBeNull();
        expect(await undeclaredResult.text()).toBe(tiny);

        const noise = new Uint8Array(randomBytes(1024));
        const noisyResult = await compressResponse(request, new Response(noise, { headers: { 'content-type': 'text/plain' } }));

        expect(noisyResult.headers.get('content-encoding')).toBeNull();
        expect(new Uint8Array(await noisyResult.arrayBuffer())).toEqual(noise);
    });

    test('compresses payloads above the async threshold and weakens strong ETags', async () => {
        const large = 'export const line = "hello world from ruimte";\n'.repeat(2500);

        for (const encoding of ['br', 'gzip', 'deflate'] as const) {
            const request = new Request('http://127.0.0.1:4210/fs/file', { headers: { 'accept-encoding': encoding } });
            const response = await compressResponse(
                request,
                new Response(large, { headers: { 'content-type': 'text/plain; charset=utf-8', etag: '"strong-1"' } })
            );
            const wire = new Uint8Array(await response.arrayBuffer());

            expect(response.headers.get('content-encoding')).toBe(encoding);
            expect(response.headers.get('etag')).toBe('W/"strong-1"');
            expect(decompress(encoding, wire)).toBe(large);
        }
    });
});
