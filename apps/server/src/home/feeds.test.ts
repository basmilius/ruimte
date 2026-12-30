import { beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { ManualClock } from '@adecore/agents/testing';
import { FakeWeb } from '../web/web-test-helpers.ts';
import { feedItems, Feeds, pickedItems } from './feeds.ts';

const NEWS = 'https://news.example/rss.xml';
const BASE = new URL(NEWS);

function rss(items: string): string {
    return `<?xml version="1.0"?><rss version="2.0"><channel><title>Example news</title>${items}</channel></rss>`;
}

function item(title: string, rest = ''): string {
    return `<item><title>${title}</title>${rest}</item>`;
}

describe('the items of a feed', () => {
    test('are the headlines of RSS as words, the newest first', () => {
        const items = feedItems(
            rss(
                item('Yesterday', '<link>/old</link><pubDate>Mon, 28 Dec 2026 09:00:00 +0100</pubDate>') +
                    item(
                        '<![CDATA[Rain &amp; <b>wind</b> &#039;today&#039; ]]>',
                        '<link>https://news.example/rain</link><pubDate>Tue, 29 Dec 2026 12:20:53 +0100</pubDate><description><![CDATA[\n<p>It pours.</p><p>Caf&eacute;s close.</p>]]></description>'
                    )
            ),
            BASE
        );

        expect(items).toEqual([
            {
                title: "Rain & wind 'today'",
                url: 'https://news.example/rain',
                at: '2026-12-29T11:20:53.000Z',
                source: 'Example news',
                category: null,
                summary: 'It pours. Cafés close.'
            },
            { title: 'Yesterday', url: 'https://news.example/old', at: '2026-12-28T08:00:00.000Z', source: 'Example news', category: null, summary: null }
        ]);
    });

    test('are the entries of Atom, each with the page it is about', () => {
        const items = feedItems(
            '<feed xmlns="http://www.w3.org/2005/Atom"><title>Releases</title><entry><title type="html">v2</title><category term="stable"/><link rel="self" href="https://a.example/v2.atom"/><link href="https://a.example/v2"/><updated>2026-12-29T10:00:00Z</updated></entry></feed>',
            BASE
        );

        expect(items).toEqual([
            { title: 'v2', url: 'https://a.example/v2', at: '2026-12-29T10:00:00.000Z', source: 'Releases', category: 'stable', summary: null }
        ]);
    });

    test('keep the order of the site when one has no time, and never link to anything but a web page', () => {
        const items = feedItems(
            rss(item('First', '<link>javascript:alert(1)</link>') + item('Second', '<pubDate>Tue, 29 Dec 2026 12:00:00 GMT</pubDate>')),
            BASE
        );

        expect(items.map(({ title, url }) => [title, url])).toEqual([
            ['First', null],
            ['Second', null]
        ]);
    });

    test.each([
        ['a web page', '<html><body><p>Hello</body></html>'],
        ['other XML', '<svg/>'],
        ['a document that declares entities', `<!DOCTYPE rss [<!ENTITY a "aaaa">]>${rss(item('&a;'))}`]
    ])('are none in %s', (_what, text) => {
        expect(() => feedItems(text, BASE)).toThrow();
    });
});

test('a card keeps or leaves out items by a word in their title, category or address', () => {
    const items = feedItems(
        rss(
            item('Editor 2.0', '<link>https://news.example/downloads/1</link>') +
                item('Phone', '<category>Reviews / Phones</category>') +
                item('A download tax', '<link>https://news.example/news/2</link>')
        ),
        BASE
    );
    const titles = (only: string[], without: string[]): string[] => pickedItems(items, { only, without }).map(({ title }) => title);

    expect(titles([], ['/Downloads/'])).toEqual(['Phone', 'A download tax']);
    expect(titles(['reviews', 'tax'], [])).toEqual(['Phone', 'A download tax']);
    expect(titles(['download'], ['/downloads/'])).toEqual(['A download tax']);
});

describe('reading a feed', () => {
    let web: FakeWeb;
    let clock: ManualClock;
    let feeds: Feeds;

    beforeEach(() => {
        web = new FakeWeb();
        clock = new ManualClock();
        feeds = new Feeds(web, clock);
    });

    test('asks a site once in five minutes, and again in a minute after it failed', async () => {
        await expect(feeds.read(NEWS)).rejects.toThrow('could not be reached');
        web.pages.set(NEWS, { body: rss(item('Rain')) });
        await expect(feeds.read(NEWS)).rejects.toThrow('could not be reached');
        expect(web.got).toHaveLength(1);
        await clock.advance(60_000);

        await Promise.all([feeds.read(NEWS), feeds.read(NEWS)]);
        await clock.advance(4 * 60_000);
        expect(await feeds.read(NEWS)).toMatchObject([{ title: 'Rain' }]);
        expect(web.got).toHaveLength(2);

        await clock.advance(60_000);
        await feeds.read(NEWS);
        expect(web.got).toHaveLength(3);
    });

    test('goes along with a redirect, but not to an address of the own network', async () => {
        web.pages.set('https://example.com/feed', { status: 301, location: NEWS });
        web.pages.set(NEWS, { body: rss(item('Rain')) });
        expect(await feeds.read('https://example.com/feed')).toHaveLength(1);

        web.pages.set('https://trick.example/feed', { status: 302, location: 'https://router.example/rss' });
        web.hosts.set('router.example', '192.168.1.1');
        await expect(feeds.read('https://trick.example/feed')).rejects.toThrow('public https address');

        web.pages.set('https://down.example/feed', { status: 302, location: 'http://news.example/rss.xml' });
        await expect(feeds.read('https://down.example/feed')).rejects.toThrow('public https address');
        expect(web.got).not.toContain('https://router.example/rss');
    });

    test.each(['http://news.example/rss.xml', 'https://127.0.0.1/rss', 'https://user:secret@news.example/rss.xml', 'no address'])(
        'never asks %s',
        async (address) => {
            await expect(feeds.read(address)).rejects.toThrow('public https address');
            expect(web.got).toEqual([]);
        }
    );

    test('says what the site answered, and stops at a feed without end', async () => {
        web.pages.set(NEWS, { status: 404 });
        await expect(feeds.read(NEWS)).rejects.toThrow('404');

        await clock.advance(60_000);
        web.pages.set(NEWS, { body: new Uint8Array(5 * 1024 * 1024) });
        await expect(feeds.read(NEWS)).rejects.toThrow('too large');
    });

    test('says the site took too long when its name is not looked up in time', async () => {
        const deadline = new AbortController();
        const timeout = spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);

        try {
            web.resolve = () => new Promise(() => {});
            const reading = feeds.read(NEWS);
            deadline.abort();

            await expect(reading).rejects.toThrow('took too long');
            expect(web.got).toEqual([]);
        } finally {
            timeout.mockRestore();
        }
    });

    test('ends after a few redirects', async () => {
        web.pages.set(NEWS, { status: 302, location: NEWS });
        await expect(feeds.read(NEWS)).rejects.toThrow('from one address to the next');
        expect(web.got).toHaveLength(4);
    });

    test('reads the letters of the character set it is written in', async () => {
        const latin = Buffer.from(rss(item('Café')).replace('version="1.0"', 'version="1.0" encoding="ISO-8859-1"'), 'latin1');
        web.pages.set(NEWS, { body: latin });

        expect(await feeds.read(NEWS)).toMatchObject([{ title: 'Café' }]);
    });
});
