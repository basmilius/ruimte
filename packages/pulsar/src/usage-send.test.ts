import { describe, expect, test } from 'bun:test';
import { sendUsageBatch, usageArchOf, usageBatchesOf, usagePlatformOf, UsageSendError } from './index.ts';

describe('the platform of a usage day', () => {
    test('keeps the ones the ingest names and calls any else other', () => {
        expect(['darwin', 'linux', 'win32', 'freebsd'].map(usagePlatformOf)).toEqual(['darwin', 'linux', 'win32', 'other']);
        expect(['arm64', 'x64', 'ia32'].map(usageArchOf)).toEqual(['arm64', 'x64', 'other']);
    });
});

describe('days as batches', () => {
    test('go as one batch while they fit, and at most a week each', () => {
        const week = Array.from({ length: 8 }, (_, i) => ({ date: `2026-10-${10 + i}` }));
        expect(usageBatchesOf(week).map((batch) => batch.days.length)).toEqual([7, 1]);
    });

    test('split at the byte cap before a week is full', () => {
        const many = Array.from({ length: 3 }, (_, i) => ({ date: `2026-10-${10 + i}`, version: 'x'.repeat(12_000) }));
        const batches = usageBatchesOf(many);
        expect(batches.map((batch) => batch.days.length)).toEqual([2, 1]);
        expect(batches.flatMap((batch) => batch.days)).toEqual(many);
    });
});

describe('sending to Observatory', () => {
    const url = 'https://ingest.example/usage';
    const batch = { days: [{ date: '2026-10-10' }] };

    test('posts the batch to the ingest without a token', async () => {
        const calls: { url: string; init: RequestInit }[] = [];

        await sendUsageBatch(url, batch, async (to, init) => {
            calls.push({ url: to, init });

            return new Response(null, { status: 204 });
        });

        expect(calls.map((call) => call.url)).toEqual([url]);
        expect(calls[0]!.init.method).toBe('POST');
        expect(new Headers(calls[0]!.init.headers).has('authorization')).toBe(false);
        expect(JSON.parse(String(calls[0]!.init.body))).toEqual(batch);
    });

    test('fails with the status and the Retry-After of an answer other than 2xx', async () => {
        const failureOf = (response: Response): Promise<unknown> => sendUsageBatch(url, batch, async () => response).catch((e: unknown) => e);
        const limited = await failureOf(new Response(null, { status: 429, headers: { 'retry-after': '3600' } }));
        expect(limited).toBeInstanceOf(UsageSendError);
        expect(limited).toMatchObject({ status: 429, retryAfterMs: 3_600_000 });
        expect(await failureOf(new Response(null, { status: 400 }))).toMatchObject({ status: 400, retryAfterMs: null });
    });
});
