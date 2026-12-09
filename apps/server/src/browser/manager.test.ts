import { describe, expect, test } from 'bun:test';
import type { BrowserFrame, BrowserInfo, LiveFrame, LiveFrameHeader } from '@ruimte/contracts';
import { LiveStreamHub } from '../streams/live-stream.ts';
import { BrowserManager, type BrowserPage } from './manager.ts';

class FakePage implements BrowserPage {
    url = 'about:blank';
    locationUrl = 'about:blank';
    title = '';
    loading = false;
    staleNativeUrl = false;
    userAgent = 'Mozilla/5.0 HeadlessChrome/153.0.0.0 Safari/537.36';
    onNavigated: ((url: string, title?: string) => void) | null = null;
    onNavigationFailed: ((error: Error) => void) | null = null;
    readonly calls: Array<[string, Record<string, unknown> | undefined]> = [];
    favicon: string | null = null;
    pageText = '';
    activeOperations = 0;
    maxActiveOperations = 0;
    nextScreenshot: Uint8Array = new Uint8Array([1, 2, 3]);
    private frameListener:
        | ((event: MessageEvent<{ data: string; sessionId: number; metadata?: { deviceWidth?: number; deviceHeight?: number } }>) => void)
        | null = null;

    addEventListener(
        _type: string,
        listener: (event: MessageEvent<{ data: string; sessionId: number; metadata?: { deviceWidth?: number; deviceHeight?: number } }>) => void
    ): void {
        this.frameListener = listener;
    }

    async navigate(url: string): Promise<void> {
        await this.operation(async () => {
            this.locationUrl = url;
            if (!this.staleNativeUrl) {
                this.url = url;
            }
            this.title = 'Example';
            this.onNavigated?.(this.staleNativeUrl ? 'about:blank' : url, this.title);
        });
    }

    async resize(): Promise<void> {
        await this.operation(() => undefined);
    }
    async back(): Promise<void> {
        await this.operation(() => undefined);
    }
    async forward(): Promise<void> {
        await this.operation(() => undefined);
    }
    async reload(): Promise<void> {
        await this.operation(() => undefined);
    }
    async type(): Promise<void> {
        await this.operation(() => undefined);
    }
    async evaluate<T>(expression: string): Promise<T> {
        return this.operation(
            () =>
                (expression === 'location.href'
                    ? this.locationUrl
                    : expression === 'navigator.userAgent'
                      ? this.userAgent
                      : expression.startsWith('(document.body')
                        ? this.pageText
                        : this.favicon) as T
        );
    }

    async cdp<T>(method: string, params?: Record<string, unknown>): Promise<T> {
        return this.operation(() => {
            this.calls.push([method, params]);
            if (method === 'Page.getNavigationHistory') {
                return { currentIndex: 1, entries: [{}, {}, {}] } as T;
            }
            if (method === 'Page.captureScreenshot') {
                queueMicrotask(() => this.emitFrame());
                return { data: Buffer.from(this.nextScreenshot).toString('base64') } as T;
            }
            return {} as T;
        });
    }

    emitFrame(bytes: Uint8Array = new Uint8Array([1, 2, 3]), sessionId = 7, metadata?: { deviceWidth?: number; deviceHeight?: number }): void {
        this.frameListener?.(
            new MessageEvent('Page.screencastFrame', {
                data: {
                    data: Buffer.from(bytes).toString('base64'),
                    sessionId,
                    metadata
                }
            })
        );
    }

    close(): void {}

    private async operation<T>(run: () => T | Promise<T>): Promise<T> {
        this.activeOperations += 1;
        this.maxActiveOperations = Math.max(this.maxActiveOperations, this.activeOperations);
        await Bun.sleep(0);
        try {
            return await run();
        } finally {
            this.activeOperations -= 1;
        }
    }
}

/* Turns the event loop until the fake page's chain of work got where a test looks; bounded by turns, never by time. */
async function until(reached: () => boolean): Promise<void> {
    for (let turn = 0; turn < 500 && !reached(); turn++) {
        await Bun.sleep(0);
    }
}

function statusesOf(manager: BrowserManager): BrowserInfo[] {
    const statuses: BrowserInfo[] = [];
    manager.subscribe('client-1', (event) => {
        if (event.event === 'browser.status') {
            statuses.push(event.payload);
        }
    });
    return statuses;
}

describe('BrowserManager', () => {
    test('keeps a page alive while control clients attach and streams only with a viewer', async () => {
        const page = new FakePage();
        const hub = new LiveStreamHub();
        const manager = new BrowserManager(hub, () => page);
        const statuses = statusesOf(manager);

        const opened = await manager.open('node-1', 'client-1', 'https://example.com', 800, 600);
        expect(opened.url).toBe('https://example.com');
        expect(opened.canGoBack).toBe(true);
        expect(page.calls).toContainEqual(['Network.setUserAgentOverride', { userAgent: 'Mozilla/5.0 Chrome/153.0.0.0 Safari/537.36' }]);
        expect(page.calls.some(([method]) => method === 'Page.startScreencast')).toBe(false);

        const frames: number[] = [];
        const unsubscribe = await hub.subscribe(opened.streamId!, (frame) => frames.push(frame.data.byteLength));
        page.emitFrame();
        await until(() => frames.length > 0 && page.calls.at(-1)?.[0] === 'Page.screencastFrameAck');
        expect(frames).toEqual([3]);
        expect(page.calls.map(([method]) => method).slice(-3)).toEqual(['Page.enable', 'Page.startScreencast', 'Page.screencastFrameAck']);

        unsubscribe();
        await until(() => page.calls.at(-1)?.[0] === 'Page.stopScreencast');
        expect(page.calls.at(-1)?.[0]).toBe('Page.stopScreencast');
        expect(statuses.some((status) => status.title === 'Example')).toBe(true);
    });

    test('a client that subscribed again keeps its newer sink when the older one lets go', async () => {
        const page = new FakePage();
        const manager = new BrowserManager(new LiveStreamHub(), () => page);
        const first: BrowserInfo[] = [];
        const second: BrowserInfo[] = [];
        const off = manager.subscribe('client-1', (event) => {
            if (event.event === 'browser.status') {
                first.push(event.payload);
            }
        });
        manager.subscribe('client-1', (event) => {
            if (event.event === 'browser.status') {
                second.push(event.payload);
            }
        });
        // A socket that reattaches subscribes before the old one lets go.
        off();

        await manager.open('node-1', 'client-1', 'https://example.com', 800, 600);
        await until(() => second.length > 0);

        expect(first).toHaveLength(0);
        expect(second.length).toBeGreaterThan(0);
    });

    test('hands over the text of a page it has open, and nothing for a node it has no page of', async () => {
        const page = new FakePage();
        const manager = new BrowserManager(new LiveStreamHub(), () => page);
        page.pageText = '  Release notes\n\nEverything is new.  ';
        await manager.open('node-1', 'client-1', 'https://example.com', 800, 600);

        expect(await manager.text('node-1')).toBe('Release notes\n\nEverything is new.');
        expect(await manager.text('node-2')).toBeNull();
        manager.closeAll();
    });

    test('normalizes local addresses without allowing local file access', async () => {
        const page = new FakePage();
        const manager = new BrowserManager(new LiveStreamHub(), () => page);
        await manager.open('node-1', 'client-1', 'localhost:3000/demo', 800, 600);
        expect(page.url).toBe('http://localhost:3000/demo');
        await expect(manager.navigate('node-1', 'client-1', 'file:///tmp/private')).rejects.toThrow('Only HTTP and HTTPS');
        manager.closeAll();
    });

    test('sends replaceable frames through the client connection when requested', async () => {
        const page = new FakePage();
        const manager = new BrowserManager(new LiveStreamHub(), () => page);
        const frames: Array<LiveFrameHeader<'browser.frame'>> = [];
        manager.subscribe('client-1', (event) => {
            if (event.event === 'browser.frame') {
                frames.push(event.payload);
            }
        });

        await manager.open('node-1', 'client-1', 'https://example.com', 800, 600, 'events', 2);
        page.emitFrame();
        await until(() => frames.length > 0 && page.activeOperations === 0);
        expect(frames).toHaveLength(1);
        expect(frames[0]).toMatchObject({ width: 1600, height: 1200 });
        expect(page.calls.filter(([method]) => method === 'Page.captureScreenshot')).toHaveLength(1);
        expect(page.calls).toContainEqual(['Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor: 2, mobile: false }]);

        manager.detach('node-1', 'client-1');
        await until(() => page.calls.at(-1)?.[0] === 'Page.stopScreencast');
        expect(page.calls.at(-1)?.[0]).toBe('Page.stopScreencast');
        manager.closeAll();
    });

    test('a client that asked for binary frames gets the bytes, one that did not gets base64', async () => {
        const pages = [new FakePage(), new FakePage()];
        let created = 0;
        const manager = new BrowserManager(new LiveStreamHub(), () => pages[created++]!);
        const live: LiveFrame[] = [];
        const json: BrowserFrame[] = [];
        manager.subscribe('client-1', (event) => {
            if ('bytes' in event) {
                live.push(event);
            }
        });
        manager.subscribe('client-2', (event) => {
            if (event.event === 'browser.frame' && !('bytes' in event)) {
                json.push(event.payload);
            }
        });

        await manager.open('node-1', 'client-1', 'https://example.com', 800, 600, 'events', 1, true);
        await manager.open('node-1', 'client-2', 'https://example.com', 800, 600, 'events');
        for (const page of pages) {
            page.emitFrame();
        }
        await until(() => live.length > 0 && json.length > 0);

        expect(live[0]).toMatchObject({ event: 'browser.frame', payload: { browserId: 'node-1' }, bytes: new Uint8Array([1, 2, 3]) });
        expect(live[0]!.payload).not.toHaveProperty('data');
        expect(json[0]!.data).toBe(Buffer.from([1, 2, 3]).toString('base64'));
        manager.closeAll();
    });

    test.each([
        ['data:image/png;base64,AQID', 'data:image/png;base64,AQID'],
        ['http://localhost/private.png', null]
    ])('sends a favicon only as an image data URL, never its page URL: %p', async (favicon, sent) => {
        const page = new FakePage();
        page.favicon = favicon;
        const manager = new BrowserManager(new LiveStreamHub(), () => page);
        const statuses = statusesOf(manager);

        await manager.open('node-1', 'client-1', 'http://localhost:3000', 800, 600);
        await Bun.sleep(0);

        expect(statuses.at(-1)?.favicon).toBe(sent);
        manager.closeAll();
    });

    test('restores a saved address when an existing page is still blank', async () => {
        const page = new FakePage();
        const manager = new BrowserManager(new LiveStreamHub(), () => page);

        await manager.open('node-1', 'client-1', 'about:blank', 800, 600);
        await manager.open('node-1', 'client-1', 'https://tweakers.net', 800, 600);

        expect(page.url).toBe('https://tweakers.net');
        manager.closeAll();
    });

    test('keeps navigation separate for clients looking at the same browser node', async () => {
        const pages: FakePage[] = [];
        const manager = new BrowserManager(new LiveStreamHub(), () => {
            const page = new FakePage();
            pages.push(page);
            return page;
        });

        const first = await manager.open('node-1', 'client-1', 'https://example.com/start', 800, 600);
        const second = await manager.open('node-1', 'client-2', 'https://example.com/start', 800, 600);
        await manager.navigate('node-1', 'client-1', 'https://example.com/first');

        expect(first.streamId).not.toBe(second.streamId);
        expect(pages.map((page) => page.url)).toEqual(['https://example.com/first', 'https://example.com/start']);
        manager.closeAll();
    });

    test('uses the document location when the native WebView URL remains blank', async () => {
        const page = new FakePage();
        page.staleNativeUrl = true;
        const manager = new BrowserManager(new LiveStreamHub(), () => page);

        const opened = await manager.open('node-1', 'client-1', 'https://tweakers.net/', 800, 600);

        expect(page.url).toBe('about:blank');
        expect(page.locationUrl).toBe('https://tweakers.net/');
        expect(opened.url).toBe('https://tweakers.net/');
        manager.closeAll();
    });

    test('serializes native WebView work across navigation, evaluation, resize and CDP', async () => {
        const page = new FakePage();
        const manager = new BrowserManager(new LiveStreamHub(), () => page);

        const opening = manager.open('node-1', 'client-1', 'https://example.com', 800, 600, 'events');
        await Promise.resolve();
        const resizing = manager.resize('node-1', 'client-1', 900, 700);
        await Promise.all([opening, resizing]);
        await until(() => page.activeOperations === 0);

        expect(page.maxActiveOperations).toBe(1);
        manager.closeAll();
    });

    test('suppresses consecutive identical screencast frames while still acknowledging CDP and replaying the latest frame to new viewers', async () => {
        const page = new FakePage();
        const hub = new LiveStreamHub();
        const manager = new BrowserManager(hub, () => page);
        const opened = await manager.open('node-1', 'client-1', 'https://example.com', 800, 600);
        const first: number[] = [];
        const offFirst = await hub.subscribe(opened.streamId!, (frame) => first.push(frame.sequence));

        page.emitFrame(new Uint8Array([1, 2, 3]), 11);
        page.emitFrame(new Uint8Array([1, 2, 3]), 12);
        page.emitFrame(new Uint8Array([4, 5, 6]), 13);
        await until(() => page.calls.filter(([method]) => method === 'Page.screencastFrameAck').length === 3);

        expect(first).toEqual([1, 2]);
        expect(page.calls.filter(([method]) => method === 'Page.screencastFrameAck')).toEqual([
            ['Page.screencastFrameAck', { sessionId: 11 }],
            ['Page.screencastFrameAck', { sessionId: 12 }],
            ['Page.screencastFrameAck', { sessionId: 13 }]
        ]);

        const second: number[] = [];
        const offSecond = await hub.subscribe(opened.streamId!, (frame) => second.push(frame.sequence));
        expect(second).toEqual([2]);

        offFirst();
        offSecond();
        manager.closeAll();
    });

    test('suppresses consecutive identical high-density capture frames', async () => {
        const page = new FakePage();
        const manager = new BrowserManager(new LiveStreamHub(), () => page);
        const frames: Array<LiveFrameHeader<'browser.frame'>> = [];
        manager.subscribe('client-1', (event) => {
            if (event.event === 'browser.frame') {
                frames.push(event.payload);
            }
        });

        await manager.open('node-1', 'client-1', 'https://example.com', 800, 600, 'events', 2);
        page.nextScreenshot = new Uint8Array([10, 20, 30]);
        page.emitFrame(new Uint8Array([1]), 21);
        await until(() => frames.length === 1 && page.activeOperations === 0);

        // Identical high-density capture is dropped; changed capture emits immediately.
        page.emitFrame(new Uint8Array([1]), 22);
        await until(() => page.calls.filter(([method]) => method === 'Page.captureScreenshot').length === 2 && page.activeOperations === 0);
        expect(frames).toHaveLength(1);

        page.nextScreenshot = new Uint8Array([10, 20, 31]);
        page.emitFrame(new Uint8Array([1]), 23);
        await until(() => frames.length === 2 && page.activeOperations === 0);
        expect(frames.map((frame) => frame.sequence)).toEqual([1, 2]);

        manager.closeAll();
    });
});
