import { describe, expect, jest, test } from 'bun:test';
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
    documentTitle = '';
    /* Null is a page that does not give its text. */
    pageText: string | null = '';
    history = {
        currentIndex: 1,
        entries: [
            { id: 11, url: 'https://example.com/first' },
            { id: 12, url: 'https://example.com/second' },
            { id: 13, url: 'https://example.com/third' }
        ]
    };
    activeOperations = 0;
    maxActiveOperations = 0;
    private readonly listeners = new Map<string, (event: MessageEvent) => void>();

    addEventListener<T>(type: string, listener: (event: MessageEvent<T>) => void): void {
        this.listeners.set(type, listener as (event: MessageEvent) => void);
    }

    emit(type: string, data: unknown = {}): void {
        this.listeners.get(type)?.(new MessageEvent(type, { data }));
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
    async reload(): Promise<void> {
        await this.operation(() => undefined);
    }
    async type(): Promise<void> {
        await this.operation(() => undefined);
    }
    async evaluate<T>(expression: string): Promise<T> {
        return this.operation(() => {
            if (expression.startsWith('(document.body')) {
                if (this.pageText === null) {
                    throw new Error('The page did not answer');
                }

                return this.pageText as T;
            }

            if (expression === 'document.title') {
                return this.documentTitle as T;
            }

            return (expression === 'location.href' ? this.locationUrl : expression === 'navigator.userAgent' ? this.userAgent : this.favicon) as T;
        });
    }

    async cdp<T>(method: string, params?: Record<string, unknown>): Promise<T> {
        return this.operation(() => {
            this.calls.push([method, params]);
            if (method === 'Page.getNavigationHistory') {
                return this.history as T;
            }
            if (method === 'Page.navigateToHistoryEntry') {
                this.history.currentIndex = this.history.entries.findIndex((entry) => entry.id === params?.entryId);
                this.locationUrl = this.history.entries[this.history.currentIndex]!.url;
            }
            if (method === 'Page.captureScreenshot') {
                queueMicrotask(() => this.emitFrame());
                return { data: Buffer.from([1, 2, 3]).toString('base64') } as T;
            }
            return {} as T;
        });
    }

    emitFrame(): void {
        this.emit('Page.screencastFrame', { data: Buffer.from([1, 2, 3]).toString('base64'), sessionId: 7 });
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

    test('hands over the text of a page it has open, and nothing for one that does not give it or a node it has no page of', async () => {
        const page = new FakePage();
        const manager = new BrowserManager(new LiveStreamHub(), () => page);
        page.pageText = '  Release notes\n\nEverything is new.  ';
        await manager.open('node-1', 'client-1', 'https://example.com', 800, 600);

        expect(await manager.text('node-1')).toBe('Release notes\n\nEverything is new.');
        expect(await manager.text('node-2')).toBeNull();
        page.pageText = '';
        expect(await manager.text('node-1')).toBe('');
        page.pageText = null;
        expect(await manager.text('node-1')).toBeNull();
        manager.closeAll();
    });

    test('a load that failed keeps its address and its reason over the page Chrome puts up for it, also after a reload', async () => {
        const page = new FakePage();
        const manager = new BrowserManager(new LiveStreamHub(), () => page);
        await manager.open('node-1', 'client-1', 'http://localhost:5199/orders', 800, 600);
        const state = async (): Promise<BrowserInfo | null> => manager.drive('node-1', { kind: 'state' });
        page.pageText = 'This site cannot be reached\n\nERR_CONNECTION_REFUSED\nReload';

        page.onNavigationFailed?.(new Error('net::ERR_CONNECTION_REFUSED'));
        page.onNavigated?.('chrome-error://chromewebdata/', 'localhost');
        await until(() => page.activeOperations === 0);
        expect(await state()).toMatchObject({ url: 'http://localhost:5199/orders', loading: false, error: 'net::ERR_CONNECTION_REFUSED' });

        // Bun reports no failure for a reload, only the page.
        await manager.command('node-1', 'client-1', 'reload');
        page.onNavigated?.('chrome-error://chromewebdata/', 'localhost');
        await until(() => page.activeOperations === 0 && page.loading === false);
        await Bun.sleep(0);
        expect(await state()).toMatchObject({ url: 'http://localhost:5199/orders', loading: false, error: 'net::ERR_CONNECTION_REFUSED' });
        manager.closeAll();
    });

    test('keeps the errors and warnings of a page since it loaded, without its requests, and tells its client once for many', async () => {
        const page = new FakePage();
        let say: (type: string, ...args: unknown[]) => void = () => undefined;
        const manager = new BrowserManager(new LiveStreamHub(), (_width, _height, console) => {
            say = console;

            return page;
        });
        const statuses = statusesOf(manager);
        await manager.open('node-1', 'client-1', 'http://localhost:5199', 800, 600);
        await until(() => page.activeOperations === 0);
        const told = statuses.length;
        jest.useFakeTimers();

        try {
            say('log', 'Ready');
            say('warning', 'Each child of %s needs a key', 'OrderList', { type: 'object', description: 'Object' });
            page.emit('Runtime.exceptionThrown', {
                exceptionDetails: {
                    text: 'Uncaught',
                    url: 'http://localhost:5199/app.js?token=abc',
                    lineNumber: 11,
                    exception: { description: 'TypeError: bad\n    at http://localhost:5199/app.js:12:5' }
                }
            });
            page.emit('Log.entryAdded', { entry: { source: 'network', level: 'error', text: 'Failed to load resource' } });
            page.emit('Log.entryAdded', { entry: { source: 'javascript', level: 'error', text: 'Blocked by CORS policy' } });
            jest.advanceTimersByTime(1_000);
        } finally {
            jest.useRealTimers();
        }

        expect(manager.errorsFor('node-1', 'client-1')?.entries).toMatchObject([
            { level: 'warning', text: 'Each child of OrderList needs a key Object' },
            { level: 'error', text: 'Uncaught TypeError: bad', source: 'http://localhost:5199/app.js:12' },
            { level: 'error', text: 'Blocked by CORS policy' }
        ]);
        expect(statuses.slice(told)).toMatchObject([{ pageErrors: { errors: 2, warnings: 1 } }]);
        expect(manager.errorsFor('node-1', 'client-2')).toBeNull();
        expect(manager.pageErrors('node-1')).toMatchObject({ errors: 2, warnings: 1 });
        expect(manager.pageErrors('node-2')).toBeNull();

        page.emit('Runtime.executionContextsCleared');
        expect(manager.errorsFor('node-1', 'client-1')).toMatchObject({ errors: 0, warnings: 0, entries: [] });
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

    test.each([
        ['back' as const, 'https://example.com/first', { canGoBack: false, canGoForward: true }],
        ['forward' as const, 'https://example.com/third', { canGoBack: true, canGoForward: false }]
    ])('goes %s in the history of the page and is done loading, also when the page reports no navigation', async (command, url, ends) => {
        const page = new FakePage();
        const manager = new BrowserManager(new LiveStreamHub(), () => page);
        await manager.open('node-1', 'client-1', 'https://example.com/second', 800, 600);
        page.documentTitle = 'The page it went to';

        expect(await manager.command('node-1', 'client-1', command)).toMatchObject({ url, title: 'The page it went to', loading: false, ...ends });
        manager.closeAll();
    });

    test('goes back over a blank page a person opened between two others', async () => {
        const page = new FakePage();
        page.history = {
            currentIndex: 3,
            entries: [
                { id: 1, url: 'about:blank' },
                { id: 2, url: 'https://example.com/first' },
                { id: 3, url: 'about:blank' },
                { id: 4, url: 'https://example.com/third' }
            ]
        };
        const manager = new BrowserManager(new LiveStreamHub(), () => page);
        expect((await manager.open('node-1', 'client-1', 'https://example.com/third', 800, 600)).canGoBack).toBe(true);

        expect(await manager.command('node-1', 'client-1', 'back')).toMatchObject({ url: 'about:blank', canGoBack: true });
        expect(await manager.command('node-1', 'client-1', 'back')).toMatchObject({ url: 'https://example.com/first', canGoBack: false });
        manager.closeAll();
    });

    test('has nothing to go back to on the first page a person opened, though the session started on a blank one', async () => {
        const page = new FakePage();
        page.history = {
            currentIndex: 1,
            entries: [
                { id: 1, url: 'about:blank' },
                { id: 2, url: 'https://example.com' }
            ]
        };
        const manager = new BrowserManager(new LiveStreamHub(), () => page);
        expect((await manager.open('node-1', 'client-1', 'https://example.com', 800, 600)).canGoBack).toBe(false);

        expect(await manager.command('node-1', 'client-1', 'back')).toMatchObject({ url: 'https://example.com', loading: false });
        expect(page.calls.map(([method]) => method)).not.toContain('Page.navigateToHistoryEntry');
        manager.closeAll();
    });

    test('a command that fails leaves the page no longer loading', async () => {
        const page = new FakePage();
        const manager = new BrowserManager(new LiveStreamHub(), () => page);
        const statuses = statusesOf(manager);
        await manager.open('node-1', 'client-1', 'https://example.com', 800, 600);
        page.reload = async () => {
            throw new Error('The page crashed');
        };

        await expect(manager.command('node-1', 'client-1', 'reload')).rejects.toThrow('The page crashed');
        expect(statuses.at(-1)?.loading).toBe(false);
        manager.closeAll();
    });

    test.each(['resize', 'Page.startScreencast'])('stops the frames when the last viewer leaves during a resize, at %s', async (step) => {
        const page = new FakePage();
        const manager = new BrowserManager(new LiveStreamHub(), () => page);
        const screencasts = () => page.calls.map(([method]) => method).filter((method) => method.endsWith('Screencast'));
        await manager.open('node-1', 'client-1', 'https://example.com', 800, 600, 'events');
        expect(screencasts()).toEqual(['Page.startScreencast']);

        const reached = Promise.withResolvers<void>();
        const held = Promise.withResolvers<void>();
        const hold = async (at: string) => {
            if (at === step) {
                reached.resolve();
                await held.promise;
            }
        };
        const cdp = page.cdp.bind(page);
        page.resize = () => hold('resize');
        page.cdp = async <T>(method: string, params?: Record<string, unknown>) => {
            await hold(method);

            return cdp<T>(method, params);
        };

        const resizing = manager.resize('node-1', 'client-1', 900, 700);
        await reached.promise;
        manager.detach('node-1', 'client-1');
        await Bun.sleep(0);
        held.resolve();
        await resizing;

        expect(screencasts().at(-1)).toBe('Page.stopScreencast');
        manager.closeAll();
    });

    test('a client that detached hears nothing of its page while an agent drives it, and hears it again once it is back', async () => {
        const page = new FakePage();
        const manager = new BrowserManager(new LiveStreamHub(), () => page);
        const statuses = statusesOf(manager);
        await manager.open('node-1', 'client-1', 'https://example.com', 800, 600);
        await until(() => page.activeOperations === 0);

        manager.detach('node-1', 'client-1');
        const heard = statuses.length;
        await manager.drive('node-1', { kind: 'go', url: 'https://example.com/driven' });
        expect(page.url).toBe('https://example.com/driven');
        expect(statuses).toHaveLength(heard);

        await manager.open('node-1', 'client-1', 'https://example.com', 800, 600);
        await manager.navigate('node-1', 'client-1', 'https://example.com/back');
        expect(statuses.at(-1)?.url).toBe('https://example.com/back');
        manager.closeAll();
    });

    test('passes on which press of a double click a press is, and takes one without a count as a single click', async () => {
        const page = new FakePage();
        const manager = new BrowserManager(new LiveStreamHub(), () => page);
        await manager.open('node-1', 'client-1', 'https://example.com', 800, 600);
        await manager.input('node-1', 'client-1', { kind: 'pointer', phase: 'down', x: 1, y: 1, button: 'left', buttons: 1 });
        await manager.input('node-1', 'client-1', { kind: 'pointer', phase: 'down', x: 1, y: 1, button: 'left', buttons: 1, clickCount: 2 });
        expect(page.calls.filter(([method]) => method === 'Input.dispatchMouseEvent').map(([, params]) => params?.clickCount)).toEqual([1, 2]);
        manager.closeAll();
    });

    test.each([
        [
            { key: 'Backspace', code: 'Backspace' },
            { type: 'rawKeyDown', windowsVirtualKeyCode: 8 }
        ],
        [
            { key: 'ArrowLeft', code: 'ArrowLeft', modifiers: 8 },
            { type: 'rawKeyDown', windowsVirtualKeyCode: 37, modifiers: 8 }
        ],
        [
            { key: 'F5', code: 'F5' },
            { type: 'rawKeyDown', windowsVirtualKeyCode: 116 }
        ],
        [
            { key: 'Enter', code: 'NumpadEnter' },
            { type: 'keyDown', windowsVirtualKeyCode: 13, text: '\r' }
        ],
        // AZERTY types an A where a US layout has its Q.
        [
            { key: 'a', code: 'KeyQ', text: 'a' },
            { type: 'keyDown', windowsVirtualKeyCode: 65, text: 'a' }
        ],
        [
            { key: 'å', code: 'KeyA', text: 'å', modifiers: 1 },
            { type: 'keyDown', windowsVirtualKeyCode: 65, text: 'å' }
        ],
        [
            { key: '.', code: 'Period', text: '.' },
            { type: 'keyDown', windowsVirtualKeyCode: 190, text: '.' }
        ],
        [
            { key: '1', code: 'Numpad1', text: '1' },
            { type: 'keyDown', windowsVirtualKeyCode: 97, text: '1' }
        ],
        [
            { key: '@', code: 'KeyQ', text: '@', modifiers: 3 },
            { type: 'keyDown', windowsVirtualKeyCode: 81, text: '@' }
        ],
        [
            { key: 'a', code: 'KeyA', text: 'a', modifiers: 2 },
            { type: 'rawKeyDown', windowsVirtualKeyCode: 65, commands: ['selectAll'] }
        ],
        [
            { key: 'Z', code: 'KeyZ', text: 'Z', modifiers: 12 },
            { type: 'rawKeyDown', windowsVirtualKeyCode: 90, commands: ['redo'] }
        ]
    ])('hands Chrome the key %o the way a keyboard on the machine would', async (pressed, expected) => {
        const page = new FakePage();
        const manager = new BrowserManager(new LiveStreamHub(), () => page);
        await manager.open('node-1', 'client-1', 'https://example.com', 800, 600);
        await manager.input('node-1', 'client-1', { kind: 'key', phase: 'down', ...pressed });
        await manager.input('node-1', 'client-1', { kind: 'key', phase: 'up', key: pressed.key, code: pressed.code });

        const [down, up] = page.calls.filter(([method]) => method === 'Input.dispatchKeyEvent').map(([, params]) => params);
        expect(down).toMatchObject(expected);
        expect(up).toMatchObject({ type: 'keyUp', windowsVirtualKeyCode: expected.windowsVirtualKeyCode });
        expect(down!.text).toBe('text' in expected ? expected.text : undefined);
        expect(up!.text).toBeUndefined();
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
});
