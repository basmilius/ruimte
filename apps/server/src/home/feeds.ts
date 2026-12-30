import { CodedError } from '@adecore/agents';
import type { Clock } from '@adecore/agents/coordination';
import { boundedBytes, getPublic, NotPublicError, TooLargeError, type PublicResponse, type PublicWeb } from '../web/public-get.ts';

/* A site is asked once in this time, however many cards and devices show its feed. */
const KEEP_MS = 5 * 60_000;

/* One that failed is asked again sooner, since the network of this machine may be what was gone. */
const KEEP_FAILED_MS = 60_000;

// Under what a reading of Home may take, so a person reads the reason from here.
const FETCH_TIMEOUT_MS = 10_000;

const MAX_BYTES = 4 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const MAX_KEPT = 64;
const MAX_ITEMS = 50;
const MAX_TITLE = 300;
const MAX_SUMMARY = 280;

const HEADERS = {
    accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8',
    'accept-encoding': 'identity',
    'user-agent': 'Ruimte feed reader'
};

const ENTITIES: Readonly<Record<string, string>> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    hellip: '…',
    lsquo: '‘',
    rsquo: '’',
    ldquo: '“',
    rdquo: '”',
    ndash: '\u2013',
    mdash: '\u2014',
    euro: '€',
    eacute: 'é',
    egrave: 'è',
    euml: 'ë',
    iuml: 'ï',
    ouml: 'ö',
    uuml: 'ü',
    auml: 'ä'
};

export interface FeedItem {
    title: string;
    url: string | null;
    /* When it was published, as an ISO time. */
    at: string | null;
    source: string;
    category: string | null;
    summary: string | null;
}

/* Which items of a feed a card shows. Words count in a title, a category or the address of an article, in any case. */
export interface FeedPick {
    /* Only items with one of these words; empty shows all. */
    only: readonly string[];
    /* No items with one of these words. */
    without: readonly string[];
}

export function pickedItems(items: readonly FeedItem[], { only, without }: FeedPick): FeedItem[] {
    return items.filter(({ title, category, url }) => {
        const words = [title, category, url].join('\n').toLowerCase();
        const has = (word: string): boolean => words.includes(word.toLowerCase());

        return (only.length === 0 || only.some(has)) && !without.some(has);
    });
}

function failure(reason: string): CodedError {
    return new CodedError('feed-failed', reason);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function listOf(value: unknown): unknown[] {
    return value === undefined ? [] : Array.isArray(value) ? value : [value];
}

function textOf(value: unknown): string {
    const [first] = listOf(value);
    const text = isRecord(first) ? first['#text'] : first;

    return typeof text === 'string' ? text : '';
}

function character(code: number, written: string): string {
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : written;
}

function decoded(text: string): string {
    return text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]{2,8}));/gi, (written, hex?: string, decimal?: string, name?: string) => {
        if (name !== undefined) {
            return Object.hasOwn(ENTITIES, name) ? ENTITIES[name]! : written;
        }

        return character(hex === undefined ? Number(decimal) : parseInt(hex, 16), written);
    });
}

/* The words of a title or a summary, which a feed often writes as HTML. */
function plain(value: unknown, max: number): string {
    const words = decoded(textOf(value).replace(/<[a-z/!][^<>]*>/gi, ' '))
        .replace(/\s+/g, ' ')
        .trim();

    return words.length > max ? `${words.slice(0, max - 1).trimEnd()}…` : words;
}

function timeOf(...values: unknown[]): string | null {
    for (const value of values) {
        const at = Date.parse(textOf(value).trim());

        if (!Number.isNaN(at)) {
            return new Date(at).toISOString();
        }
    }

    return null;
}

/* The page an item is about: the text of an RSS link, or the address of the Atom link that is no feed or enclosure. */
function linkOf(value: unknown, base: URL): string | null {
    const links = listOf(value);
    const atom = links.filter(isRecord).find((link) => typeof link['@href'] === 'string' && (link['@rel'] ?? 'alternate') === 'alternate');
    const written = (atom === undefined ? textOf(links.find((link) => textOf(link) !== '')) : String(atom['@href'])).trim();
    const url = written !== '' && URL.canParse(written, base.href) ? new URL(written, base.href) : null;

    return url?.protocol === 'https:' || url?.protocol === 'http:' ? url.href : null;
}

function parsed(text: string): unknown {
    // An entity a document declares itself can grow a small one without end, and no feed needs one.
    if (/<!ENTITY/i.test(text)) {
        throw failure('This feed is not one Ruimte reads.');
    }

    try {
        return Bun.XML.parse(text);
    } catch {
        throw failure('This address has no RSS or Atom feed.');
    }
}

/* The items of an RSS or Atom document, the newest first. */
export function feedItems(text: string, base: URL): FeedItem[] {
    const document = parsed(text);
    const root = isRecord(document) ? document : {};
    const rss = isRecord(root.rss) ? root.rss : root['rdf:RDF'];
    const channel = isRecord(rss) ? listOf(rss.channel)[0] : root.feed;

    if (!isRecord(channel)) {
        throw failure('This address has no RSS or Atom feed.');
    }

    const source = plain(channel.title, MAX_TITLE) || base.hostname;
    // RSS 1.0 has its items beside the channel.
    const entries = [...listOf(channel.item), ...listOf(channel.entry), ...(isRecord(rss) ? listOf(rss.item) : [])];

    const items = entries.filter(isRecord).map((entry): FeedItem => {
        const category = listOf(entry.category)
            .map((given) => plain(isRecord(given) && typeof given['@term'] === 'string' ? given['@term'] : given, MAX_TITLE))
            .filter((given) => given !== '')
            .join(', ')
            .slice(0, MAX_TITLE);
        const summary = plain(entry.description ?? entry.summary ?? entry.content, MAX_SUMMARY);

        return {
            title: plain(entry.title, MAX_TITLE) || summary || source,
            url: linkOf(entry.link, base),
            at: timeOf(entry.pubDate, entry.published, entry.updated, entry['dc:date']),
            source,
            category: category === '' ? null : category,
            summary: summary === '' ? null : summary
        };
    });

    // One without a time keeps the feed in the order its site chose.
    const ordered = items.every(({ at }) => at !== null) ? items.toSorted((left, right) => right.at!.localeCompare(left.at!)) : items;

    return ordered.slice(0, MAX_ITEMS);
}

function textIn(bytes: Uint8Array, contentType: string | null): string {
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, 200));
    const charset = /charset="?([\w-]+)/i.exec(contentType ?? '')?.[1] ?? /^[^<]*<\?xml[^>]*encoding=["']([\w-]+)/i.exec(head)?.[1] ?? 'utf-8';

    try {
        return new TextDecoder(charset).decode(bytes);
    } catch {
        return new TextDecoder().decode(bytes);
    }
}

interface KeptFeed {
    at: number;
    /* The items, or why there are none. */
    read: FeedItem[] | CodedError;
}

function answerOf({ read }: KeptFeed): FeedItem[] {
    if (read instanceof CodedError) {
        throw read;
    }

    return read;
}

/*
 * Reads the RSS and Atom feeds the cards on Home name. An agent picks the address, so only a public https page is read,
 * without cookies or credentials, and each redirect is checked like the address itself.
 */
export class Feeds {
    private readonly web: PublicWeb;
    private readonly clock: Pick<Clock, 'now'>;
    private readonly kept = new Map<string, KeptFeed>();
    private readonly pending = new Map<string, Promise<FeedItem[]>>();

    constructor(web: PublicWeb, clock: Pick<Clock, 'now'>) {
        this.web = web;
        this.clock = clock;
    }

    /* Throws a `CodedError` a person can read when there is no feed to show. */
    async read(address: string): Promise<FeedItem[]> {
        const kept = this.kept.get(address);

        if (kept !== undefined && this.clock.now() - kept.at < (kept.read instanceof CodedError ? KEEP_FAILED_MS : KEEP_MS)) {
            return answerOf(kept);
        }

        const underway = this.pending.get(address);

        if (underway !== undefined) {
            return await underway;
        }

        const reading = this.readNow(address).finally(() => this.pending.delete(address));
        this.pending.set(address, reading);

        return await reading;
    }

    private async readNow(address: string): Promise<FeedItem[]> {
        const read = await this.fetch(address).catch((error: CodedError) => error);
        const kept = { at: this.clock.now(), read };
        this.kept.delete(address);
        this.kept.set(address, kept);

        while (this.kept.size > MAX_KEPT) {
            this.kept.delete(this.kept.keys().next().value!);
        }

        return answerOf(kept);
    }

    /* Fails only with a `CodedError`. */
    private async fetch(address: string): Promise<FeedItem[]> {
        // Aborted at the end as well, which closes the connection of an answer that was not read to its end.
        const done = new AbortController();
        const deadline = AbortSignal.timeout(FETCH_TIMEOUT_MS);

        try {
            const { response, url } = await this.follow(address, AbortSignal.any([deadline, done.signal]));

            if (response.status < 200 || response.status > 299) {
                throw failure(`${url.hostname} answered with ${response.status} instead of a feed.`);
            }

            return feedItems(textIn(await boundedBytes(response.body, MAX_BYTES), response.contentType), url);
        } catch (error) {
            if (error instanceof CodedError) {
                throw error;
            }

            if (error instanceof NotPublicError) {
                throw failure('A feed needs a public https address.');
            }

            if (error instanceof TooLargeError) {
                throw failure('This feed is too large to read.');
            }

            throw failure(deadline.aborted ? 'The site of this feed took too long to answer.' : 'The site of this feed could not be reached.');
        } finally {
            done.abort();
        }
    }

    private async follow(address: string, signal: AbortSignal): Promise<{ response: PublicResponse; url: URL }> {
        if (!URL.canParse(address)) {
            throw new NotPublicError();
        }

        let url = new URL(address);

        for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
            const response = await getPublic(this.web, url, signal, HEADERS);

            if (response.status < 300 || response.status > 399 || response.location === null || !URL.canParse(response.location, url.href)) {
                return { response, url };
            }

            url = new URL(response.location, url.href);
        }

        throw failure('This feed sends its reader from one address to the next.');
    }
}
