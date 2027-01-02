import { beforeEach, describe, expect, test } from 'bun:test';
import { getPublic } from './public-get.ts';
import { FakeWeb } from './web-test-helpers.ts';

const PAGE = new URL('https://news.example/rss.xml');

describe('a lookup that is slower than the time a read may take', () => {
    let web: FakeWeb;
    let lookup: ReturnType<typeof Promise.withResolvers<string[]>>;
    let deadline: AbortController;

    beforeEach(() => {
        web = new FakeWeb();
        web.pages.set(PAGE.href, { body: 'late' });
        lookup = Promise.withResolvers();
        web.resolve = () => lookup.promise;
        deadline = new AbortController();
    });

    test.each([
        ['an address', () => lookup.resolve(['93.184.216.34'])],
        ['several addresses', () => lookup.resolve(['2606:4700:4700::1111', '93.184.216.34'])],
        ['a failure', () => lookup.reject(new Error('getaddrinfo ENOTFOUND news.example'))]
    ])('ends the read at once, and nothing happens when it answers later with %s', async (_what, answer) => {
        const unhandled: unknown[] = [];
        const note = (reason: unknown): void => void unhandled.push(reason);
        process.on('unhandledRejection', note);

        try {
            const read = getPublic(web, PAGE, deadline.signal, {});
            const reason = new Error('out of time');
            deadline.abort(reason);
            await expect(read).rejects.toBe(reason);

            answer();
            await new Promise((resolve) => setImmediate(resolve));

            expect(web.got).toEqual([]);
            expect(unhandled).toEqual([]);
        } finally {
            process.off('unhandledRejection', note);
        }
    });

    test('is not started when the time is already over', async () => {
        let lookups = 0;
        web.resolve = async () => {
            lookups++;

            return ['93.184.216.34'];
        };
        deadline.abort();

        await expect(getPublic(web, PAGE, deadline.signal, {})).rejects.toBe(deadline.signal.reason);
        expect(lookups).toBe(0);
        expect(web.got).toEqual([]);
    });
});

test('a lookup that answers in time is read, and one that fails says so', async () => {
    const web = new FakeWeb();
    web.pages.set(PAGE.href, { body: 'news' });
    web.hosts.set(PAGE.hostname, '192.0.78.9');
    const { signal } = new AbortController();

    expect(await getPublic(web, PAGE, signal, {})).toMatchObject({ status: 200 });

    web.resolve = () => Promise.reject(new Error('getaddrinfo ENOTFOUND news.example'));
    await expect(getPublic(web, PAGE, signal, {})).rejects.toThrow('ENOTFOUND');
});
