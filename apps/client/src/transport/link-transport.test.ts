import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { deflateRawSync } from 'node:zlib';
import { BYTES_CHUNK_MAX, PROTOCOL_VERSION, REQUEST_SCHEMAS, encodeBytesReply, encodeLiveFrame } from '@ruimte/contracts';
import i18next from 'i18next';
import type { LinkProblem } from '@/telemetry/events';
import { linkMetrics, type PageMetric } from '@/telemetry/metrics';
import wire from '../../../ios/Packages/RuimtePulsar/Tests/RuimtePulsarTests/Fixtures/wire.json';
import type { SignalRoute, TransportError, TransportStatus } from '../transport-api/transport';
import { LinkTransport, RECONNECT_AWAY_MAX_MS, RECONNECT_QUICK_MAX_MS, RETRY_SPACING_MS, type Link, type LinkEvents } from './link-transport';

class FakeLink implements Link {
    // The frames of requests; the protocol check the transport sends on its own lands in `checks`.
    readonly sent: string[] = [];
    readonly checks: string[] = [];
    closed = false;
    readonly events: LinkEvents;

    constructor(events: LinkEvents) {
        this.events = events;
    }

    send(data: string): void {
        (data.includes('"id":"protocol"') ? this.checks : this.sent).push(data);
    }

    close(): void {
        if (this.closed) {
            return;
        }
        this.closed = true;
        queueMicrotask(() => this.events.close(null));
    }
}

function answerCheck(link: FakeLink, features: readonly string[]): void {
    link.events.message(JSON.stringify({ id: 'protocol', ok: true, result: { protocol: PROTOCOL_VERSION, features } }));
}

function open(link: FakeLink, signaled?: SignalRoute, features: readonly string[] = Object.keys(REQUEST_SCHEMAS)): void {
    link.events.open(signaled);
    answerCheck(link, features);
}

// Fake timers leave setImmediate alone. Each step runs the timers due in that millisecond, then every promise they started.
async function tick(ms = 0): Promise<void> {
    for (let i = 0; i < ms; i++) {
        jest.advanceTimersByTime(1);
        await new Promise((resolve) => setImmediate(resolve));
    }
    await new Promise((resolve) => setImmediate(resolve));
}

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    jest.useRealTimers();
});

type TransportArguments = ConstructorParameters<typeof LinkTransport>;

interface SetupOptions extends NonNullable<TransportArguments[2]> {
    address?: TransportArguments[0];
    onOpen?(events: LinkEvents): void;
}

function setup({ address = 'ws://machine/ws', onOpen, ...options }: SetupOptions = {}) {
    const links: FakeLink[] = [];
    const transport = new LinkTransport(
        address,
        (_url, events) => {
            onOpen?.(events);
            const link = new FakeLink(events);
            links.push(link);
            return link;
        },
        options
    );
    return { transport, links };
}

describe('LinkTransport', () => {
    const piece = { mime: 'video/mp4', size: 3, version: '1-3', offset: 0 };
    const resource = { kind: 'file', path: 'clip.mp4' } as const;

    test('readBytes asks for a binary reply and resolves with the bytes it carries', async () => {
        const { transport, links } = setup();
        await tick();
        open(links[0]!);
        const read = transport.readBytes({ resource, offset: 0, length: 3 });
        const frame = JSON.parse(links[0]!.sent[0]!) as { id: string; type: string; payload: { binary?: boolean; acceptEncoding?: string } };
        expect(frame).toMatchObject({ type: 'bytes.read', payload: { binary: true, acceptEncoding: 'deflate-raw' } });
        links[0]!.events.message(encodeBytesReply(frame.id, piece, new Uint8Array([7, 8, 9])));
        expect(await read).toEqual({ ...piece, bytes: new Uint8Array([7, 8, 9]), binary: true });
    });

    test('readFileBytes asks fs.readBytes for a binary reply and resolves with the bytes it carries', async () => {
        const { transport, links } = setup();
        await tick();
        open(links[0]!);
        const read = transport.readFileBytes({ path: '/work/a/report.pdf', within: '/work/a', offset: 0, length: 3, version: '1-3' });
        const frame = JSON.parse(links[0]!.sent[0]!) as { id: string; type: string; payload: object };
        expect(frame).toMatchObject({
            type: 'fs.readBytes',
            payload: { path: '/work/a/report.pdf', within: '/work/a', version: '1-3', binary: true, acceptEncoding: 'deflate-raw' }
        });
        links[0]!.events.message(encodeBytesReply(frame.id, piece, new Uint8Array([7, 8, 9])));
        expect(await read).toEqual({ ...piece, bytes: new Uint8Array([7, 8, 9]), binary: true });
    });

    test('readBytes omits acceptEncoding when DecompressionStream is unavailable', async () => {
        const original = globalThis.DecompressionStream;
        // @ts-expect-error simulating an environment without DecompressionStream
        globalThis.DecompressionStream = undefined;

        try {
            const { transport, links } = setup();
            await tick();
            open(links[0]!);
            const read = transport.readBytes({ resource, offset: 0, length: 3, acceptEncoding: 'deflate-raw' });
            const frame = JSON.parse(links[0]!.sent[0]!) as { id: string; payload: { binary?: boolean; acceptEncoding?: string } };
            expect(frame.payload.binary).toBe(true);
            expect(frame.payload.acceptEncoding).toBeUndefined();
            links[0]!.events.message(encodeBytesReply(frame.id, piece, new Uint8Array([7, 8, 9])));
            expect(await read).toEqual({ ...piece, bytes: new Uint8Array([7, 8, 9]), binary: true });
        } finally {
            globalThis.DecompressionStream = original;
        }
    });

    test('readBytes inflates a deflate-raw binary reply up to BYTES_CHUNK_MAX and strips encoding', async () => {
        const { transport, links } = setup();
        await tick();
        open(links[0]!);
        const raw = new Uint8Array(BYTES_CHUNK_MAX);
        raw.set(new TextEncoder().encode('<!doctype html><html><body>hello</body></html>'));
        const deflated = new Uint8Array(deflateRawSync(raw));
        const htmlPiece = { mime: 'text/html; charset=utf-8', size: raw.byteLength, version: 'page-1', offset: 0 };

        const read = transport.readBytes({ resource: { kind: 'designPage', pageId: 'page-1' }, offset: 0, length: BYTES_CHUNK_MAX });
        const { id } = JSON.parse(links[0]!.sent[0]!) as { id: string };
        links[0]!.events.message(encodeBytesReply(id, { ...htmlPiece, encoding: 'deflate-raw' }, deflated));

        const resolved = await read;
        expect(resolved).toEqual({ ...htmlPiece, bytes: raw, binary: true });
        expect('encoding' in resolved).toBe(false);
    });

    test('readBytes rejects a deflate-raw reply that is corrupt or inflates past the length it asked for with bad-reply', async () => {
        const problems: LinkProblem[] = [];
        const { transport, links } = setup({ report: (problem) => problems.push(problem), log: { info: () => undefined, warn: () => undefined } });
        await tick();
        open(links[0]!);

        const bomb = new Uint8Array(deflateRawSync(new Uint8Array(1025)));
        const malformedCases = [new Uint8Array([0xff, 0xff, 0xff, 0xff]), new Uint8Array(0), bomb];

        for (const badBytes of malformedCases) {
            const read = transport.readBytes({ resource, offset: 0, length: 1024 });
            const { id } = JSON.parse(links[0]!.sent.at(-1)!) as { id: string };
            links[0]!.events.message(encodeBytesReply(id, { ...piece, encoding: 'deflate-raw' }, badBytes));
            await expect(read).rejects.toMatchObject({ code: 'bad-reply' });
        }

        expect(problems).toEqual([{ kind: 'unread', frame: { kind: 'bad-reply', request: 'bytes.read' } }]);
        transport.dispose();
    });

    test('readBytes rejects a JSON answer, since a machine answers a binary request in binary', async () => {
        const { transport, links } = setup();
        await tick();
        open(links[0]!);
        const read = transport.readBytes({ resource, offset: 0, length: 3 });
        const { id } = JSON.parse(links[0]!.sent[0]!) as { id: string };
        links[0]!.events.message(JSON.stringify({ id, ok: true, result: { ...piece, data: Buffer.from([7, 8, 9]).toString('base64') } }));
        await expect(read).rejects.toMatchObject({ code: 'bad-reply' });
    });

    test('a binary reply to a request that did not ask for one is dropped', async () => {
        const { transport, links } = setup();
        await tick();
        open(links[0]!);
        let settled = false;
        void transport.request('bytes.read', { resource, offset: 0, length: 3 }).finally(() => {
            settled = true;
        });
        const { id } = JSON.parse(links[0]!.sent[0]!) as { id: string };
        links[0]!.events.message(encodeBytesReply(id, piece, new Uint8Array([7, 8, 9])));
        await tick();
        expect(settled).toBe(false);
    });

    test('a live frame reaches the handlers of its event with its header and bytes', async () => {
        const { transport, links } = setup();
        await tick();
        open(links[0]!);
        const received: Array<[unknown, number[]]> = [];
        const stop = transport.onLiveFrame('browser.frame', (header, bytes) => received.push([header, [...bytes]]));
        transport.onLiveFrame('device.frame', () => received.push(['device', []]));
        const header = { browserId: 'node-1', sequence: 3, width: 800, height: 600 };
        links[0]!.events.message(encodeLiveFrame({ event: 'browser.frame', payload: header, bytes: new Uint8Array([4, 5]) }));
        stop();
        links[0]!.events.message(encodeLiveFrame({ event: 'browser.frame', payload: header, bytes: new Uint8Array([6]) }));
        expect(received).toEqual([[header, [4, 5]]]);
    });

    test('an open link that moves onto a relay says so to the subscribers, and a closed one is never relayed', async () => {
        const { transport, links } = setup();
        await tick();
        const heard: TransportStatus[] = [];
        transport.subscribeStatus((status) => heard.push(status));
        open(links[0]!);
        expect(transport.connection.relayed).toBe(false);
        links[0]!.events.route?.(true);
        expect(transport.connection.relayed).toBe(true);
        expect(heard).toEqual(['open', 'open']);
        links[0]!.events.route?.(true);
        expect(heard).toHaveLength(2);

        links[0]!.events.close('The machine stopped answering');
        expect(transport.connection.relayed).toBe(false);
        links[0]!.events.route?.(true);
        expect(transport.connection.relayed).toBe(false);
    });

    test('an open link says which route its signals took, and a closed one took none', async () => {
        const { transport, links } = setup();
        await tick();
        open(links[0]!, 'lan');
        expect(transport.connection.signaled).toBe('lan');
        links[0]!.events.close('The direct connection closed');
        expect(transport.connection.signaled).toBeNull();
    });

    test('a link opens only once the machine answered the protocol check, and carries the features it named', async () => {
        const { transport, links } = setup();
        await tick();
        links[0]!.events.open();
        expect(transport.status).toBe('connecting');
        expect(links[0]!.checks).toHaveLength(1);
        answerCheck(links[0]!, ['chat.list']);
        expect(transport.connection).toMatchObject({ status: 'open', features: ['chat.list'] });

        transport.reconnect();
        await tick(600);
        expect(transport.connection.features).toEqual(['chat.list']);
        open(links[1]!, undefined, ['chat.list', 'session.attach']);
        expect(transport.connection.features).toEqual(['chat.list', 'session.attach']);
        transport.dispose();
    });

    test('a protocol check that traveled right behind the proof is not asked again', async () => {
        const { transport, links } = setup();
        await tick();
        expect(JSON.parse(links[0]!.events.firstFrame!()!)).toMatchObject({ id: 'protocol', type: 'endpoint.info' });
        open(links[0]!);
        expect(links[0]!.checks).toEqual([]);
        expect(transport.status).toBe('open');
        transport.dispose();
    });

    test('keeps the parsed EndpointInfo from the protocol check while open and clears it on close', async () => {
        const { transport, links } = setup();
        await tick();
        links[0]!.events.open();
        links[0]!.events.message(
            JSON.stringify({
                id: 'protocol',
                ok: true,
                result: {
                    protocol: PROTOCOL_VERSION,
                    id: 'daemon-1',
                    label: 'Studio',
                    platform: 'darwin',
                    version: '1.0.0',
                    reachability: 'loopback',
                    authenticated: false,
                    features: ['endpoint.info']
                }
            })
        );
        expect(transport.connection.endpointInfo).toMatchObject({ id: 'daemon-1', label: 'Studio' });

        links[0]!.events.close(null);
        expect(transport.connection.endpointInfo).toBeUndefined();
        transport.dispose();
    });

    test('a machine that names no features is refused as older, on whatever link it comes over', async () => {
        const { transport, links } = setup();
        await tick();
        links[0]!.events.open();
        links[0]!.events.message(JSON.stringify({ id: 'protocol', ok: true, result: { protocol: PROTOCOL_VERSION } }));
        expect(transport.status).toBe('closed');
        expect(transport.connection.failure).toBe(i18next.t('machines:protocol.daemon-older'));
        expect(links[0]!.closed).toBe(true);
        await tick(600);
        expect(links).toHaveLength(2);
        transport.dispose();
    });

    test('a machine that never answers the protocol check fails the attempt and is tried again', async () => {
        const { transport, links } = setup({ gateTimeoutMs: 20 });
        await tick();
        links[0]!.events.open();
        await tick(19);
        expect(transport.status).toBe('connecting');
        await tick(2);
        expect(transport.status).toBe('closed');
        expect(transport.connection.failure).toBe(i18next.t('machines:connection.noAnswer', { seconds: 0 }));
        expect(links[0]!.closed).toBe(true);
        await tick(600);
        expect(links).toHaveLength(2);
        transport.dispose();
    });

    test('an answer to the protocol check ends the wait', async () => {
        const { transport, links } = setup();
        await tick();
        open(links[0]!);
        await tick(30_000);
        expect(transport.status).toBe('open');
        transport.dispose();
    });

    test('a route the link names while the protocol check is out is the route the open link has', async () => {
        const { transport, links } = setup();
        await tick();
        links[0]!.events.open();
        links[0]!.events.route?.(true);
        expect(transport.status).toBe('connecting');
        answerCheck(links[0]!, ['chat.list']);
        expect(transport.connection).toMatchObject({ status: 'open', relayed: true });
        transport.dispose();
    });

    test('a link that opens before the opener returned still gets the protocol check', async () => {
        const links: FakeLink[] = [];
        const transport = new LinkTransport('ws://machine/ws', (_url, events) => {
            events.open();
            const link = new FakeLink(events);
            links.push(link);
            return link;
        });
        await tick();
        expect(links[0]!.checks).toHaveLength(1);
        answerCheck(links[0]!, ['chat.list']);
        expect(transport.status).toBe('open');
        transport.dispose();
    });

    test('a link that fails says why, and the reason stays until a link opens again', async () => {
        const { transport, links } = setup();
        const statuses: TransportStatus[] = [];
        transport.subscribeStatus((status) => statuses.push(status));
        await tick();
        links[0]!.events.close('No network path to the machine');
        expect(transport.connection).toMatchObject({ status: 'closed', attempts: 1, failure: 'No network path to the machine' });

        await tick(600);
        expect(links).toHaveLength(2);
        expect(transport.connection).toMatchObject({ status: 'connecting', failure: 'No network path to the machine' });
        open(links[1]!);
        expect(transport.connection).toMatchObject({ status: 'open', attempts: 0, failure: null });
        expect(statuses).toEqual(['closed', 'connecting', 'open']);
        transport.dispose();
    });

    test('reconnect replaces the link and nothing the old one says afterwards counts', async () => {
        const { transport, links } = setup();
        const events: unknown[] = [];
        transport.on('session.list-changed', (payload) => events.push(payload));
        await tick();
        open(links[0]!);

        transport.reconnect();
        expect(links[0]!.closed).toBe(true);
        await tick(600);
        expect(links).toHaveLength(2);
        links[0]!.events.message(JSON.stringify({ type: 'event', event: 'session.list-changed', payload: {} }));
        open(links[0]!);
        expect(events).toEqual([]);
        expect(transport.status).toBe('connecting');

        open(links[1]!);
        links[1]!.events.message(JSON.stringify({ type: 'event', event: 'session.list-changed', payload: {} }));
        expect(events).toEqual([{}]);
        transport.dispose();
    });

    test('a link that fails while it is being opened is not kept as the link', async () => {
        let failFirst = true;
        const { transport } = setup({
            onOpen: (events) => {
                if (failFirst) {
                    failFirst = false;
                    events.close('The machine could not be reached');
                }
            }
        });
        await tick();
        expect(transport.connection).toMatchObject({ status: 'closed', failure: 'The machine could not be reached' });
        await expect(transport.request('session.list', {})).rejects.toThrow(/not connected/);
        transport.dispose();
    });

    test('an opener that throws is a failed attempt, and the loop tries again', async () => {
        const opened: FakeLink[] = [];
        const warnings: unknown[][] = [];
        const transport = new LinkTransport(
            'ws://machine/ws',
            (_url, events) => {
                if (opened.length === 0) {
                    opened.push(new FakeLink(events));
                    throw new Error('RTCPeerConnection is not available');
                }
                const link = new FakeLink(events);
                opened.push(link);
                return link;
            },
            { log: { info: () => undefined, warn: (...parts: unknown[]) => warnings.push(parts) } }
        );
        await tick();
        expect(transport.connection).toMatchObject({
            status: 'closed',
            attempts: 1,
            failure: 'Could not open a connection: RTCPeerConnection is not available'
        });
        await tick(600);
        expect(opened).toHaveLength(2);
        open(opened[1]!);
        expect(transport.status).toBe('open');
        expect(warnings.length).toBeGreaterThan(0);
        transport.dispose();
    });

    test('a resolver that throws before returning a promise enters backoff', async () => {
        const transport = new LinkTransport(
            () => {
                throw new Error('No ticket');
            },
            (_url, events) => new FakeLink(events),
            { log: { info: () => undefined, warn: () => undefined } }
        );
        await tick();
        expect(transport.connection).toMatchObject({ status: 'closed', attempts: 1, failure: 'No ticket' });
        transport.dispose();
        expect(jest.getTimerCount()).toBe(0);
    });

    test('replacing a pending address cancels its timer and ignores a late answer', async () => {
        const first = Promise.withResolvers<string>();
        const opened: string[] = [];
        let address = first.promise;
        const transport = new LinkTransport(
            () => address,
            (url, events) => {
                opened.push(url);
                return new FakeLink(events);
            }
        );

        address = Promise.resolve('ws://new/ws');
        transport.reconnect();
        expect(jest.getTimerCount()).toBe(1);
        first.resolve('ws://old/ws');
        await tick();
        expect(opened).toEqual(['ws://new/ws']);

        address = new Promise<string>(() => undefined);
        transport.reconnect();
        transport.dispose();
        expect(jest.getTimerCount()).toBe(0);
    });

    test('a link that cannot send the protocol check closes and retries', async () => {
        const { transport, links } = setup();
        await tick();
        const link = links[0]!;
        link.send = () => {
            throw new Error('Link closed');
        };
        link.events.open();
        expect(link.closed).toBe(true);
        expect(transport.connection).toMatchObject({ status: 'closed', attempts: 1 });
        await tick(600);
        expect(links).toHaveLength(2);
        transport.dispose();
        expect(jest.getTimerCount()).toBe(0);
    });

    test('a status listener that reconnects while reconnecting opens only the last link', async () => {
        const { transport, links } = setup();
        await tick();
        open(links[0]!);
        const stop = transport.subscribeStatus((status) => {
            if (status === 'connecting') {
                stop();
                transport.reconnect();
            }
        });
        transport.reconnect();
        await tick();
        expect(links).toHaveLength(2);
        open(links[1]!);
        expect(transport.status).toBe('open');
        transport.dispose();
    });

    test('an address that never resolves gives up and tries again', async () => {
        let asked = 0;
        const { transport, links } = setup({
            address: () => {
                asked += 1;
                return asked === 1 ? new Promise<string>(() => undefined) : Promise.resolve('ws://machine/ws');
            },
            addressTimeoutMs: 20,
            log: { info: () => undefined, warn: () => undefined }
        });
        await tick(40);
        expect(transport.connection).toMatchObject({ status: 'closed', attempts: 1, failure: i18next.t('machines:connection.noAddress', { seconds: 0 }) });
        await tick(600);
        expect(asked).toBe(2);
        expect(links).toHaveLength(1);
        transport.dispose();
    });

    test('reconnect opens a new link even when the old one never reports its close', async () => {
        const links: FakeLink[] = [];
        const transport = new LinkTransport('ws://machine/ws', (_url, events) => {
            const link = new FakeLink(events);
            // A link that closes without a word, which a transport must not wait on forever.
            link.close = () => {
                link.closed = true;
            };
            links.push(link);
            return link;
        });
        await tick();
        open(links[0]!);
        const reply = transport.request('session.list', {});
        transport.reconnect();
        expect(links[0]!.closed).toBe(true);
        await expect(reply).rejects.toThrow(/closed before the machine answered/);
        await tick();
        expect(links).toHaveLength(2);
        expect(transport.status).toBe('connecting');
        open(links[1]!);
        expect(transport.status).toBe('open');
        transport.dispose();
    });

    describe('request timeout', () => {
        async function opened(report?: (problem: LinkProblem) => void) {
            const { transport, links } = setup({ requestTimeoutMs: 50, report });
            await tick();
            open(links[0]!);
            return { transport, link: links[0]! };
        }

        function idOf(link: FakeLink, index: number): string {
            return (JSON.parse(link.sent[index]!) as { id: string }).id;
        }

        test('a failed send rejects only its request and leaves no timer or later timeout report', async () => {
            const problems: LinkProblem[] = [];
            const { transport, link } = await opened((problem) => problems.push(problem));
            const pending = transport.request('session.list', {});
            link.send = () => {
                throw new Error('Send failed');
            };

            await expect(transport.request('chat.list', {})).rejects.toMatchObject({ code: 'send-failed', request: 'chat.list', message: 'Send failed' });
            await expect(transport.request('usage.refreshLimits', {})).rejects.toMatchObject({ code: 'send-failed', request: 'usage.refreshLimits' });
            link.events.message(JSON.stringify({ id: idOf(link, 0), ok: true, result: { sessions: [] } }));
            expect(await pending).toEqual({ sessions: [] });
            expect(jest.getTimerCount()).toBe(0);
            await tick(60);
            expect(problems).toEqual([]);
            transport.dispose();
        });

        test('a request the machine never answers fails once its time is up, and a late reply is dropped', async () => {
            const { transport, link } = await opened();
            const reply = transport.request('session.list', {});
            let settled = false;
            reply.catch(() => undefined).finally(() => (settled = true));
            await tick(49);
            expect(settled).toBe(false);
            await tick(1);
            await expect(reply).rejects.toMatchObject({ code: 'timeout' });
            link.events.message(JSON.stringify({ id: idOf(link, 0), ok: true, result: { sessions: [] } }));
        });

        test('a request the closing link takes down names the request and where it was asked', async () => {
            const { transport, link } = await opened();
            const reply = transport.request('session.list', {});
            link.events.close(null);
            const error = (await reply.catch((reason: unknown) => reason)) as TransportError;

            expect(error.code).toBe('disconnected');
            expect(error.request).toBe('session.list');
            expect((error.cause as Error).name).toBe('RequestCallSite');
            expect((error.cause as Error).stack).toContain('link-transport.test.ts');
            transport.dispose();
        });

        test('a request that waits on a model, a history or a download waits past the timeout for its answer', async () => {
            const { transport } = await opened();
            const replies = [
                transport.request('editor.generate', { id: 'g1', purpose: 'explain', prompt: 'What does this do?' }),
                transport.request('git.bundle', {} as never),
                transport.request('git.fetchBundle', {} as never),
                transport.request('provider.installAgent', { id: 'agent' }),
                transport.request('provider.update', { provider: 'claude' }),
                transport.request('usage.refreshLimits', {})
            ];
            let settled = 0;
            for (const reply of replies) {
                reply.catch(() => undefined).finally(() => settled++);
            }
            await tick(60);
            expect(settled).toBe(0);
            transport.dispose();
            await expect(replies[0]!).rejects.toThrow(/closed before the machine answered/);
            await Promise.allSettled(replies);
        });
    });

    test('pending requests fail when the link goes, and a disposed transport stays down', async () => {
        const { transport, links } = setup();
        await tick();
        open(links[0]!);
        const reply = transport.request('session.list', {});
        transport.dispose();
        await expect(reply).rejects.toThrow(/closed before the machine answered/);
        await tick(600);
        expect(links).toHaveLength(1);
    });

    test('dispose ends even an unbounded request without waiting for a close event', async () => {
        const { transport, links } = setup();
        await tick();
        const link = links[0]!;
        open(link);

        link.close = () => {
            link.closed = true;
        };

        const reply = transport.request('usage.refreshLimits', {});
        transport.dispose();

        expect(transport.status).toBe('closed');
        expect(link.closed).toBe(true);
        await expect(reply).rejects.toMatchObject({ code: 'disconnected' });
        await expect(transport.request('session.list', {})).rejects.toMatchObject({ code: 'not-connected' });
    });

    describe('reconnect jitter', () => {
        test.each([
            { bound: 'half the backoff at least', random: 0, waitMs: 250 },
            { bound: 'the whole backoff at most', random: 1, waitMs: 500 }
        ])('the first retry waits $bound', async ({ random, waitMs }) => {
            const { transport, links } = setup({ random: () => random });
            await tick();
            links[0]!.events.close(null);
            await tick(waitMs - 1);
            expect(links).toHaveLength(1);
            await tick(1);
            expect(links).toHaveLength(2);
            transport.dispose();
        });

        test('dispose leaves no timer behind', async () => {
            const { transport, links } = setup({ random: () => 0.5 });
            await tick();
            links[0]!.events.close(null);
            await tick();
            transport.dispose();
            expect(jest.getTimerCount()).toBe(0);
        });
    });
    describe('the pauses between tries', () => {
        const LADDER_MS = [500, 1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000];

        let clock = 0;

        /* A transport on a clock a test moves, whose pauses are never cut short by chance. */
        function paced(options: Partial<SetupOptions> = {}) {
            const context = setup({ random: () => 1, now: () => clock, log: { info: () => undefined, warn: () => undefined }, ...options });

            return {
                ...context,

                /* Ends the newest attempt without an answer and says how long the transport waits before the next. */
                async fail(): Promise<number> {
                    context.links.at(-1)!.events.close('Away', undefined, true);
                    await settle();

                    return context.transport.connection.retryAt! - clock;
                },

                async waitOut(): Promise<void> {
                    await pass(context.transport.connection.retryAt! - clock);
                }
            };
        }

        async function settle(): Promise<void> {
            await new Promise((resolve) => setImmediate(resolve));
        }

        /* In small steps, so a timer that runs halfway reads a clock that is there as well. */
        async function pass(ms: number): Promise<void> {
            for (let left = ms; left > 0; left -= 100) {
                const step = Math.min(left, 100);
                clock += step;
                jest.advanceTimersByTime(step);
                await settle();
            }
        }

        async function away(options: Partial<SetupOptions> = {}): Promise<ReturnType<typeof paced>> {
            const machine = paced(options);
            await settle();

            while ((await machine.fail()) < RECONNECT_AWAY_MAX_MS) {
                await machine.waitOut();
            }

            return machine;
        }

        test('of a machine that never answered double up to a minute, and stay there', async () => {
            const machine = paced();
            await settle();
            const pauses: number[] = [];

            for (const _ of LADDER_MS) {
                pauses.push(await machine.fail());
                await machine.waitOut();
            }

            expect(pauses).toEqual(LADDER_MS);
            expect(machine.links).toHaveLength(LADDER_MS.length + 1);
            machine.transport.dispose();
        });

        test('a pause of a minute ends on the minute and not before', async () => {
            const machine = await away();
            const tries = machine.links.length;
            await pass(RECONNECT_AWAY_MAX_MS - 1);
            expect(machine.links).toHaveLength(tries);
            await pass(1);
            expect(machine.links).toHaveLength(tries + 1);
            machine.transport.dispose();
        });

        test('of a machine that dropped stay short for two minutes, and grow after that', async () => {
            const machine = paced();
            await settle();
            open(machine.links[0]!);
            const droppedAt = clock;
            const quick: number[] = [];
            const later: number[] = [];

            while (later.at(-1) !== RECONNECT_AWAY_MAX_MS) {
                (clock - droppedAt < 120_000 ? quick : later).push(await machine.fail());
                await machine.waitOut();
            }

            expect(quick.slice(0, 7)).toEqual([500, 1_000, 2_000, 4_000, 8_000, 10_000, 10_000]);
            expect(Math.max(...quick)).toBe(RECONNECT_QUICK_MAX_MS);
            expect(later).toEqual([20_000, 40_000, 60_000]);
            machine.transport.dispose();
        });

        test('a link let go because nothing came over it any more counts as a drop', async () => {
            const machine = paced();
            await settle();
            open(machine.links[0]!);
            machine.transport.reconnect();
            await settle();

            for (let i = 0; i < 8; i++) {
                expect(await machine.fail()).toBeLessThanOrEqual(RECONNECT_QUICK_MAX_MS);
                await machine.waitOut();
            }

            machine.transport.dispose();
        });

        test('never pass the ceiling a machine was given, however long it is away', async () => {
            const machine = paced({ maxPauseMs: RECONNECT_QUICK_MAX_MS });
            await settle();

            for (let i = 0; i < 30; i++) {
                expect(await machine.fail()).toBeLessThanOrEqual(RECONNECT_QUICK_MAX_MS);
                await machine.waitOut();
            }

            machine.transport.dispose();
        });

        test('a person who comes back gets one try at once, which keeps the reason on the row and the long pause behind it', async () => {
            const machine = await away();
            const tries = machine.links.length;
            await pass(RETRY_SPACING_MS);
            machine.transport.retry('person');
            await settle();
            expect(machine.links).toHaveLength(tries + 1);
            expect(machine.transport.connection).toMatchObject({ status: 'connecting', failure: 'Away' });
            expect(machine.transport.connection.attempts).toBeGreaterThan(1);
            expect(await machine.fail()).toBe(RECONNECT_AWAY_MAX_MS);
            machine.transport.dispose();
        });

        test('a network that comes back gets a try at once and short pauses after it', async () => {
            const machine = await away();
            const tries = machine.links.length;
            await pass(RETRY_SPACING_MS);
            machine.transport.retry('network');
            await settle();
            expect(machine.links).toHaveLength(tries + 1);
            expect(await machine.fail()).toBe(5_000);
            await machine.waitOut();
            expect(await machine.fail()).toBe(10_000);
            machine.transport.dispose();
        });

        test('a network that comes back during a try starts it over, and no long pause follows', async () => {
            const machine = await away();
            await machine.waitOut();
            const tries = machine.links.length;
            machine.transport.retry('network');
            await settle();
            expect(machine.links).toHaveLength(tries + 1);
            expect(machine.transport.status).toBe('connecting');
            expect(await machine.fail()).toBe(5_000);
            machine.transport.dispose();
        });

        test('a network that comes and goes leaves a try five seconds to succeed', async () => {
            const machine = await away();
            await machine.waitOut();
            const tries = machine.links.length;

            for (let i = 0; i < 49; i++) {
                machine.transport.retry('network');
                await pass(100);
            }

            expect(machine.links).toHaveLength(tries + 1);
            await pass(100);
            machine.transport.retry('network');
            await settle();
            expect(machine.links).toHaveLength(tries + 2);
            machine.transport.dispose();
        });

        test('a person who comes back starts a try over only when the computer slept through it', async () => {
            const machine = await away();
            await machine.waitOut();
            const tries = machine.links.length;
            machine.transport.retry('person');
            await settle();
            expect(machine.links).toHaveLength(tries);
            clock += 3_600_000;
            machine.transport.retry('person');
            await settle();
            expect(machine.links).toHaveLength(tries + 1);
            machine.transport.dispose();
        });

        test.each(['person', 'network'] as const)(
            'a %s reason that repeats ten times a second starts no try within five seconds of the last',
            async (reason) => {
                const machine = await away();
                const startedAt = [clock];
                let tries = machine.links.length;

                for (let i = 0; i < 600; i++) {
                    machine.transport.retry(reason);
                    await pass(100);

                    if (machine.links.length > tries) {
                        tries = machine.links.length;
                        startedAt.push(clock);
                        await machine.fail();
                    }
                }

                const gaps = startedAt.slice(1).map((at, i) => at - startedAt[i]!);

                expect(gaps.length).toBeGreaterThan(5);
                expect(Math.min(...gaps)).toBeGreaterThanOrEqual(RETRY_SPACING_MS);
                machine.transport.dispose();
            }
        );

        test('no reason touches an open link, or one that was let go', async () => {
            const machine = paced();
            await settle();
            open(machine.links[0]!);
            machine.transport.retry('person');
            machine.transport.retry('network');
            await pass(1_000);
            expect(machine.links).toHaveLength(1);
            expect(machine.transport.status).toBe('open');
            machine.transport.dispose();
            machine.transport.retry('network');
            await pass(60_000);
            expect(machine.links).toHaveLength(1);
        });

        test('a computer that slept through a pause tries as soon as it wakes, with short pauses after it', async () => {
            const machine = await away();
            const tries = machine.links.length;
            await pass(1_000);
            clock += 3_600_000;
            await pass(5_000);
            expect(machine.links).toHaveLength(tries + 1);
            expect(await machine.fail()).toBe(5_000);
            machine.transport.dispose();
        });

        test('a short sleep takes its time off the pause', async () => {
            const machine = await away();
            const tries = machine.links.length;
            clock += 58_000;
            await pass(5_000);
            expect(machine.links).toHaveLength(tries + 1);
            machine.transport.dispose();
        });

        test('no timer is left once the transport is let go in a long pause', async () => {
            const machine = await away();
            machine.transport.dispose();
            expect(jest.getTimerCount()).toBe(0);
        });
    });
    describe('reports', () => {
        function reported(options: { requestTimeoutMs?: number; now?: () => number } = {}) {
            const problems: LinkProblem[] = [];
            const context = setup({
                dropGraceMs: 1_000,
                ...options,
                report: (problem) => problems.push(problem),
                log: { info: () => undefined, warn: () => undefined }
            });
            return { ...context, problems };
        }

        test.each(['dispose', 'reconnect'] as const)('%s cancels the protocol timer and ignores a late refusal', async (action) => {
            const { transport, links, problems } = reported();
            await tick();
            const link = links[0]!;
            link.events.open();
            transport[action]();

            expect(jest.getTimerCount()).toBe(0);

            link.events.message(JSON.stringify({ id: 'protocol', ok: false }));

            expect(problems).toEqual([]);

            transport.dispose();
        });

        test('a link that drops while open and stays down, with its close code, and not one this transport closed itself', async () => {
            const { transport, links, problems } = reported();
            await tick();
            open(links[0]!);
            links[0]!.events.close(null, 1006);
            await tick(999);
            expect(problems).toEqual([]);
            await tick(1);
            expect(problems).toEqual([{ kind: 'dropped', code: 1006 }]);
            open(links.at(-1)!);
            transport.reconnect();
            await tick();
            open(links.at(-1)!);
            transport.dispose();
            await tick();
            expect(problems).toEqual([{ kind: 'dropped', code: 1006 }]);
        });

        test('a drop the reconnect mends within the grace is no report', async () => {
            const { transport, links, problems } = reported();
            await tick();
            open(links[0]!);
            links[0]!.events.close(null, 1006);
            await tick(600);
            open(links[1]!);
            await tick(1_000);
            expect(problems).toEqual([]);
            transport.dispose();
        });

        test('a drop is not reported while the broker says the machine itself is away, and is once it only stays unreachable', async () => {
            const away = reported();
            await tick();
            open(away.links[0]!);
            away.links[0]!.events.close(null);
            await tick(600);
            away.links[1]!.events.close('The machine is not connected', undefined, true);
            await tick(400);
            expect(away.problems).toEqual([]);
            away.transport.dispose();

            const unreachable = reported();
            await tick();
            open(unreachable.links[0]!);
            unreachable.links[0]!.events.close(null);
            await tick(600);
            unreachable.links[1]!.events.close('No network path');
            await tick(400);
            expect(unreachable.problems).toEqual([{ kind: 'dropped', code: null }]);
            unreachable.transport.dispose();
        });

        test('a computer that slept through a wait gives the machine that wait again, once', async () => {
            let clock = 0;
            const { transport, links, problems } = reported({ requestTimeoutMs: 50, now: () => clock });
            await tick();
            open(links[0]!);
            transport.request('session.list', {}).catch(() => undefined);
            clock = 3_600_000;
            await tick(50);
            expect(problems).toEqual([]);
            clock = 7_200_000;
            await tick(50);
            expect(problems).toEqual([{ kind: 'timeout', request: 'session.list' }]);

            links[0]!.events.close(null, 1006);
            clock = 10_800_000;
            await tick(1_000);
            expect(problems).toHaveLength(1);
            await tick(1_000);
            expect(problems.at(-1)).toEqual({ kind: 'dropped', code: 1006 });
            transport.dispose();
        });

        test('a drop is not reported once nobody holds the transport any more', async () => {
            const { transport, links, problems } = reported();
            await tick();
            open(links[0]!);
            links[0]!.events.close(null, 1006);
            transport.dispose();
            await tick(1_000);
            expect(problems).toEqual([]);
        });

        test('an attempt that fails before it opened is no drop', async () => {
            const { transport, links, problems } = reported();
            await tick();
            links[0]!.events.close(null, 1006);
            expect(problems).toEqual([]);
            transport.dispose();
        });

        test('a request without an answer in time, by its type only', async () => {
            const { transport, links, problems } = reported({ requestTimeoutMs: 50 });
            await tick();
            open(links[0]!);
            const reply = transport.request('session.list', {});
            reply.catch(() => undefined);
            await tick(50);
            expect(problems).toEqual([{ kind: 'timeout', request: 'session.list' }]);
            transport.dispose();
        });

        test('a machine refused at the protocol check, with the reason', async () => {
            const { transport, links, problems } = reported();
            await tick();
            links[0]!.events.open();
            links[0]!.events.message(JSON.stringify({ id: 'protocol', ok: true, result: { protocol: PROTOCOL_VERSION } }));
            expect(problems).toEqual([{ kind: 'refused', mismatch: 'daemon-older' }]);
            transport.dispose();
        });

        test('a frame it cannot read, once per kind and by the event type only', async () => {
            const { transport, links, problems } = reported();
            await tick();
            open(links[0]!);
            const invalid = JSON.stringify({ type: 'event', event: 'project.summary', payload: { secret: '/Users/someone' } });
            links[0]!.events.message(invalid);
            links[0]!.events.message(invalid);
            links[0]!.events.message('not json');
            links[0]!.events.message(JSON.stringify({ type: 'event' }));
            links[0]!.events.message(JSON.stringify({ type: 'event', event: 'session.list-changed', payload: {} }));
            expect(problems).toEqual([
                { kind: 'unread', frame: { kind: 'invalid-event', event: 'project.summary', field: 'summary', issue: 'invalid_type' } },
                { kind: 'unread', frame: { kind: 'not-json' } },
                { kind: 'unread', frame: { kind: 'malformed' } }
            ]);
            transport.dispose();
        });

        // The inputs are the shared fixtures the iPhone app reads too (`generate-swift.ts`).
        const fromNewerMachine = [
            { what: 'a reply with a word it does not know', request: 'task.list', payload: { projectId: 'p-1' }, fixture: 'request.task.list.result' },
            { what: 'a reply with a list element it cannot read', request: 'chat.list', payload: {}, fixture: 'request.chat.list.result' }
        ] as const;

        test.each(fromNewerMachine)('$what resolves with what it could read and is reported once, by counts only', async ({ request, payload, fixture }) => {
            const { transport, links, problems } = reported();
            const { input, output, degraded } = toleratedFixture(fixture);
            await tick();
            open(links[0]!);

            const answers: unknown[] = [];

            for (let i = 0; i < 2; i++) {
                const reply = transport.request(request, payload);
                const { id } = JSON.parse(links[0]!.sent.at(-1)!) as { id: string };
                links[0]!.events.message(JSON.stringify({ id, ok: true, result: input }));
                answers.push(await reply);
            }

            expect(answers).toEqual([output, output]);
            expect(problems).toEqual([{ kind: 'degraded', frame: { request }, ...countsOf(degraded) }]);
            transport.dispose();
        });

        test('an event with a word it does not know reaches its handlers and is reported once', async () => {
            const { transport, links, problems } = reported();
            const { input, output, degraded } = toleratedFixture('event.chat.status');
            const heard: unknown[] = [];
            transport.on('chat.status', (payload) => heard.push(payload));
            await tick();
            open(links[0]!);

            const frame = JSON.stringify({ type: 'event', event: 'chat.status', payload: input });
            links[0]!.events.message(frame);
            links[0]!.events.message(frame);

            expect(heard).toEqual([output, output]);
            expect(problems).toEqual([{ kind: 'degraded', frame: { event: 'chat.status' }, ...countsOf(degraded) }]);
            transport.dispose();
        });

        test('a reply it cannot read is refused and reported once, by its request', async () => {
            const { transport, links, problems } = reported();
            await tick();
            open(links[0]!);

            for (let i = 0; i < 2; i++) {
                const reply = transport.request('chat.list', {});
                const { id } = JSON.parse(links[0]!.sent.at(-1)!) as { id: string };
                links[0]!.events.message(JSON.stringify({ id, ok: true, result: { chats: 'none' } }));
                await expect(reply).rejects.toMatchObject({ code: 'bad-reply' });
            }

            expect(problems).toEqual([{ kind: 'unread', frame: { kind: 'bad-reply', request: 'chat.list', field: 'chats', issue: 'invalid_type' } }]);
            transport.dispose();
        });
    });
});

interface ToleratedFixture {
    schema: string;
    input: unknown;
    output: unknown;
    degraded: { kind: string }[];
}

function toleratedFixture(schema: string): ToleratedFixture {
    const found = (wire.tolerated as ToleratedFixture[]).find((entry) => entry.schema === schema);

    if (found === undefined) {
        throw new Error(`No tolerated fixture for ${schema}`);
    }

    return found;
}

function countsOf(degraded: readonly { kind: string }[]): { members: number; dropped: number; words: number } {
    const count = (kind: string): number => degraded.filter((entry) => entry.kind === kind).length;

    return { members: count('unknown-member'), dropped: count('dropped-element'), words: count('unknown-word') };
}

describe('what the transport measures', () => {
    function measured({ socket = false, ...options }: { gateTimeoutMs?: number; socket?: boolean } = {}) {
        let clock = 1_000;
        const metrics: PageMetric[] = [];
        const context = setup({
            ...options,
            now: () => clock,
            random: () => 0,
            meter: linkMetrics(
                (metric) => metrics.push(metric),
                () => socket
            )
        });
        return {
            ...context,
            metrics,
            advance(ms: number) {
                clock += ms;
            }
        };
    }

    test('link.connect: the time an attempt took to open, by the path it went', async () => {
        const run = measured();
        await tick();
        run.advance(240);
        run.links[0]!.events.route?.(true);
        open(run.links[0]!, 'broker');
        expect(run.metrics).toEqual([{ kind: 'distribution', name: 'link.connect', value: 240, attributes: { path: 'turn', outcome: 'ok' } }]);
        run.transport.dispose();
    });

    test('link.connect and link.reconnect: a failed attempt, with the time until it failed and why', async () => {
        const run = measured({ gateTimeoutMs: 20 });
        await tick();
        run.links[0]!.events.open('lan');
        run.advance(20);
        await tick(21);
        expect(run.metrics).toEqual([
            { kind: 'distribution', name: 'link.connect', value: 20, attributes: { path: 'lan', outcome: 'failed' } },
            { kind: 'count', name: 'link.reconnect', attributes: { reason: 'timeout' } }
        ]);
        run.transport.dispose();
    });

    test('link.reconnect: an open link that drops, and this machine socket as the local path', async () => {
        const run = measured({ socket: true });
        await tick();
        open(run.links[0]!);
        run.links[0]!.events.close('gone', 1006);
        expect<unknown[]>(run.metrics.map((metric) => (metric.name === 'link.reconnect' ? metric.attributes.reason : metric.attributes))).toEqual([
            { path: 'local', outcome: 'ok' },
            'dropped'
        ]);
        run.transport.dispose();
    });

    test('request.duration: the wait for an answer, by the path of the link and nothing of the request', async () => {
        const run = measured();
        await tick();
        open(run.links[0]!);
        const reply = run.transport.request('session.detach', { sessionId: 'node-1' });
        const frame = JSON.parse(run.links[0]!.sent[0]!) as { id: string };
        run.advance(35);
        run.links[0]!.events.message(JSON.stringify({ id: frame.id, ok: true, result: {} }));
        await reply;
        expect(run.metrics.at(-1)).toEqual({ kind: 'distribution', name: 'request.duration', value: 35, attributes: { path: 'direct' } });
        run.transport.dispose();
    });

    test('request.duration: a stream of pieces and a request that waits on something else are not measured', async () => {
        const run = measured();
        await tick();
        open(run.links[0]!);
        const before = run.metrics.length;
        void run.transport.readBytes({ resource: { kind: 'file', path: '/a.mp4' }, offset: 0, length: 4 }).catch(() => undefined);
        void run.transport.request('git.clone', { url: 'https://example.test/a.git', folder: '/tmp/a' } as never).catch(() => undefined);

        for (const sent of run.links[0]!.sent.slice(-2)) {
            const frame = JSON.parse(sent) as { id: string };
            run.links[0]!.events.message(JSON.stringify({ id: frame.id, ok: false, error: { code: 'x', message: 'x' } }));
        }

        await tick();

        expect(run.metrics.length).toBe(before);
        run.transport.dispose();
    });
});
