import { describe, expect, test } from 'bun:test';
import { cachedJson, entityTagOf, etagMatches } from './http.ts';

describe('etagMatches', () => {
    const etag = 'W/"0123456789abcdef"';

    test.each([
        [null, false],
        ['', false],
        ['*', true],
        [' * ', true],
        ['W/"0123456789abcdef"', true],
        ['"0123456789abcdef"', true],
        ['"other", W/"0123456789abcdef", "third"', true],
        ['"other", "third"', false],
        ['w/"0123456789abcdef"', false],
        ['0123456789abcdef', false]
    ] as const)('matches %p -> %p', (header, expected) => {
        expect(etagMatches(header, etag)).toBe(expected);
    });
});

describe('cachedJson', () => {
    test('returns 200 with a weak content ETag and answers 304 on matching If-None-Match', async () => {
        const body = { ok: true, items: ['a', 'b'] };
        const first = await cachedJson(new Request('https://pulsar.ruimte.app/v1/models/catalog'), body, 'public, max-age=300');
        const etag = first.headers.get('etag');

        expect(first.status).toBe(200);
        expect(first.headers.get('cache-control')).toBe('public, max-age=300');
        expect(first.headers.get('content-type')).toBe('application/json; charset=utf-8');
        expect(etag).toBe(await entityTagOf(JSON.stringify(body)));
        expect(await first.json()).toEqual(body);

        const cached = await cachedJson(
            new Request('https://pulsar.ruimte.app/v1/models/catalog', { headers: { 'if-none-match': etag! } }),
            body,
            'public, max-age=300'
        );

        expect(cached.status).toBe(304);
        expect(cached.headers.get('etag')).toBe(etag);
        expect(cached.headers.get('cache-control')).toBe('public, max-age=300');
        expect((await cached.arrayBuffer()).byteLength).toBe(0);

        const changed = await cachedJson(
            new Request('https://pulsar.ruimte.app/v1/models/catalog', { headers: { 'if-none-match': etag! } }),
            { ok: true, items: ['a', 'b', 'c'] },
            'public, max-age=300'
        );

        expect(changed.status).toBe(200);
        expect(changed.headers.get('etag')).not.toBe(etag);
    });
});
