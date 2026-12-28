import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { CodedError } from '@adecore/agents';
import {
    BROWSER_FAVICON_MAX_BYTES,
    BrowserInfoSchema,
    PAGE_TEXT_EXPRESSION,
    PageErrorLog,
    agentAddressProblem,
    normalizeUrl,
    type BrowserDriveAction,
    type BrowserInfo,
    type BrowserInput,
    type LiveFrameHeader,
    type LiveStreamFrame,
    type PageErrors
} from '@ruimte/contracts';
import { bestEffort } from '../best-effort.ts';
import { LiveSinks, type LiveEvent, type LiveSink } from '../client-sinks.ts';
import { FrameFanout, streamKeyOf } from '../streams/frame-fanout.ts';
import type { LiveFrameSource, LiveStreamHub } from '../streams/live-stream.ts';
import { keyEventOf } from './key-event.ts';
import { browserLine, consoleLine, thrownLine, type BrowserLogEntry, type ThrownException } from './page-console.ts';

interface HistoryEntry {
    id: number;
    url: string;
}

interface NavigationHistory {
    currentIndex: number;
    entries: HistoryEntry[];
}

interface ScreencastFrame {
    data: string;
    metadata?: { deviceWidth?: number; deviceHeight?: number };
    sessionId: number;
}

interface CapturedFrame {
    data: string;
}

type PublishFrame = (frame: { sequence: number; width: number; height: number; data: Uint8Array }) => void;

export interface BrowserPage {
    readonly url: string;
    readonly title: string;
    readonly loading: boolean;
    onNavigated: ((url: string, title?: string) => void) | null;
    onNavigationFailed: ((error: Error) => void) | null;
    addEventListener<T>(type: string, listener: (event: MessageEvent<T>) => void): void;
    navigate(url: string): Promise<void>;
    resize(width: number, height: number): Promise<void>;
    reload(): Promise<void>;
    type(text: string): Promise<void>;
    evaluate<T = unknown>(expression: string): Promise<T>;
    cdp<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
    close(): void;
}

/* Bun keeps the console calls of a page to itself and hands them to a callback the page is made with. */
type PageConsole = (type: string, ...args: unknown[]) => void;

type BrowserPageFactory = (width: number, height: number, console: PageConsole) => BrowserPage;

type BrowserErrorCode = 'bad-address' | 'browser-not-found' | 'browser-unavailable';

class BrowserError extends CodedError<BrowserErrorCode> {}

function addressOf(input: string): string {
    const value = normalizeUrl(input);
    const problem = agentAddressProblem(value);
    if (problem === 'invalid') {
        throw new BrowserError('bad-address', 'Enter a valid web address');
    }
    if (problem === 'scheme') {
        throw new BrowserError('bad-address', 'Only HTTP and HTTPS pages can be opened');
    }
    return value;
}

/* The page Chrome puts up for a load that failed, after it reported the failure. */
const FAILURE_PAGE = 'chrome-error:';
const PAGE_ERRORS_PAUSE_MS = 250;
const JPEG_QUALITY = 78;
const LOCATION_EXPRESSION = 'location.href';
const TITLE_EXPRESSION = 'document.title';
const USER_AGENT_EXPRESSION = 'navigator.userAgent';
const FAVICON_ADDRESS_EXPRESSION = `
(() => {
    const declared = [...document.querySelectorAll('link[rel~="icon"]')].at(-1)?.href;
    return declared && declared !== 'data:,' ? declared : new URL('/favicon.ico', location.href).href;
})()
`;
const FAVICON_EXPRESSION = `
(async () => {
    const href = ${FAVICON_ADDRESS_EXPRESSION.trim()};
    const response = await fetch(href, { credentials: 'include' });
    if (!response.ok) return null;
    let type = (response.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase();
    if ((!type || type === 'application/octet-stream') && new URL(href).pathname.toLowerCase().endsWith('.ico')) type = 'image/x-icon';
    if (!/^image\\/[a-z0-9.+-]+$/.test(type)) return null;
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > ${BROWSER_FAVICON_MAX_BYTES}) return null;
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    }
    return 'data:' + type + ';base64,' + btoa(binary);
})()
`;

/* The page one step back or forward; null at the end, and for the blank page every session starts on, which nobody opened. */
function historyEntry(history: NavigationHistory, step: -1 | 1): HistoryEntry | null {
    const index = history.currentIndex + step;
    const isStart = history.entries.slice(0, index + 1).every((entry) => entry.url === 'about:blank');

    return isStart ? null : (history.entries[index] ?? null);
}

/* The page answers this itself, and a client refuses a whole status over a favicon the wire does not take. */
function validFavicon(value: unknown): string | null {
    return BrowserInfoSchema.shape.favicon.safeParse(value).data ?? null;
}

class BrowserSession implements LiveFrameSource {
    // Whether its client still hears its status; a detached page stays open.
    attached = true;
    readonly id: string;
    readonly clientId: string;
    readonly streamId: string;
    private readonly page: BrowserPage;
    private readonly changed: (state: BrowserInfo) => void;
    private width: number;
    private height: number;
    private deviceScaleFactor = 1;
    private state: BrowserInfo;
    private pageTail = Promise.resolve<unknown>(undefined);
    private resizeTail = Promise.resolve<unknown>(undefined);
    private publish: PublishFrame | null = null;
    private sequence = 0;
    private streaming = false;
    // Whether the hub wants frames, which stays so while a resize pauses them.
    private watched = false;
    private bootstrapping = false;
    private capturingHighDensityFrame = false;
    private faviconAddress: string | null = null;
    private readonly errors = new PageErrorLog(Date.now());
    private errorsTimer: ReturnType<typeof setTimeout> | null = null;

    constructor(id: string, clientId: string, streamId: string, page: BrowserPage, width: number, height: number, changed: (state: BrowserInfo) => void) {
        this.id = id;
        this.clientId = clientId;
        this.streamId = streamId;
        this.page = page;
        this.width = width;
        this.height = height;
        this.changed = changed;
        this.state = {
            browserId: id,
            url: page.url || 'about:blank',
            title: page.title,
            loading: page.loading,
            canGoBack: false,
            canGoForward: false,
            error: null,
            favicon: null,
            streamId
        };
        page.onNavigated = (url, title) => {
            if (this.bootstrapping) {
                return;
            }
            if (url.startsWith(FAILURE_PAGE)) {
                void this.readFailure();
                return;
            }
            const reportedUrl = url === 'about:blank' && this.state.loading && this.state.url !== 'about:blank' ? this.state.url : url;
            this.update({ url: reportedUrl, title: title ?? page.title ?? '', loading: false, error: null });
            queueMicrotask(() => {
                void this.refreshPage(reportedUrl);
            });
        };
        page.onNavigationFailed = (error) => {
            if (!this.bootstrapping) {
                this.update({ loading: false, error: error.message });
            }
        };
        page.addEventListener<ThrownException>('Runtime.exceptionThrown', (event) => this.logged(thrownLine(event.data)));
        page.addEventListener<BrowserLogEntry>('Log.entryAdded', (event) => {
            // The page may refuse the fetch of its own icon, which is Ruimte's request and not a fault of the page.
            if (this.faviconAddress === null || !event.data.entry?.text?.includes(`'${this.faviconAddress}'`)) {
                this.logged(browserLine(event.data));
            }
        });
        // The document is gone the moment its contexts are, before the next one runs a script. A step within one document clears nothing.
        page.addEventListener('Runtime.executionContextsCleared', () => {
            this.errors.clear(Date.now());
            this.errorsChanged();
        });
        page.addEventListener<ScreencastFrame>('Page.screencastFrame', (event) => {
            const frame = event.data;
            const publish = this.publish;
            if (publish && this.deviceScaleFactor > 1) {
                this.captureHighDensityFrame(publish, frame.sessionId);
                return;
            }
            void bestEffort(
                'enqueueCdp',
                this.enqueueCdp('Page.screencastFrameAck', {
                    sessionId: frame.sessionId
                })
            );
            if (!publish) {
                return;
            }
            this.emitFrame(
                publish,
                Buffer.from(frame.data, 'base64'),
                Math.round(frame.metadata?.deviceWidth ?? this.width),
                Math.round(frame.metadata?.deviceHeight ?? this.height)
            );
        });
    }

    async prepare(): Promise<void> {
        this.bootstrapping = true;
        try {
            await this.enqueuePage(() => this.page.navigate('about:blank'));
            const current = await this.enqueuePage(() => this.page.evaluate<unknown>(USER_AGENT_EXPRESSION)).catch(() => null);
            if (typeof current === 'string' && current.includes('HeadlessChrome/')) {
                await bestEffort(
                    'enqueueCdp',
                    this.enqueueCdp('Network.setUserAgentOverride', {
                        userAgent: current.replace('HeadlessChrome/', 'Chrome/')
                    })
                );
            }
            await bestEffort('listen to the console of a page', this.enqueueCdp('Runtime.enable'));
            await bestEffort('listen to the console of a page', this.enqueueCdp('Log.enable'));
        } finally {
            this.bootstrapping = false;
        }
    }

    info(): BrowserInfo {
        return { ...this.state, pageErrors: this.errors.counts() };
    }

    pageErrors(): PageErrors {
        return this.errors.read();
    }

    console(type: string, args: readonly unknown[]): void {
        this.logged(consoleLine(type, args));
    }

    private logged(line: ReturnType<typeof consoleLine>): void {
        if (line !== null) {
            this.errors.add(line.level, line.text, line.source, Date.now());
            this.errorsChanged();
        }
    }

    /* One status for all that a page logs in a moment, since a page may log in a loop. */
    private errorsChanged(): void {
        this.errorsTimer ??= setTimeout(() => {
            this.errorsTimer = null;
            this.changed(this.info());
        }, PAGE_ERRORS_PAUSE_MS);
    }

    /* The text of the page as it stands, null when it could not be read. Nothing here navigates, reloads or clicks. */
    async text(): Promise<string | null> {
        const value = await this.enqueuePage(() => this.page.evaluate<unknown>(PAGE_TEXT_EXPRESSION)).catch(() => null);
        return typeof value === 'string' ? value.trim() : null;
    }

    /* A png of the page as it stands, for an agent that asked for a picture of what it is working on. */
    async capture(): Promise<Uint8Array> {
        const captured = await this.enqueueCdp<CapturedFrame>('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
        return Buffer.from(captured.data, 'base64');
    }

    async navigate(input: string): Promise<void> {
        const url = addressOf(input);
        this.update({ url, loading: true, error: null, favicon: null });
        try {
            await this.enqueuePage(() => this.page.navigate(url));
            this.update({ url: await this.currentUrl(url), title: this.page.title ?? '', loading: this.page.loading, error: null });
            await this.refreshHistory();
        } catch (error) {
            if (this.state.loading) {
                this.update({ loading: false, error: error instanceof Error ? error.message : 'Page failed to load' });
            }
        }
    }

    resize(width: number, height: number, deviceScaleFactor: number): Promise<void> {
        const next = this.resizeTail.then(() => this.performResize(width, height, deviceScaleFactor));
        this.resizeTail = next.catch(() => undefined);
        return next;
    }

    private async performResize(width: number, height: number, deviceScaleFactor: number): Promise<void> {
        if (this.width === width && this.height === height && this.deviceScaleFactor === deviceScaleFactor) {
            return;
        }
        const publish = this.publish;
        if (this.streaming) {
            await this.stopScreencast();
        }
        this.width = width;
        this.height = height;
        this.deviceScaleFactor = deviceScaleFactor;
        await this.enqueuePage(() => this.page.resize(width, height));
        await this.enqueueCdp('Emulation.setDeviceMetricsOverride', {
            width,
            height,
            deviceScaleFactor,
            mobile: false
        });
        // The last viewer may have left while the page was resized.
        if (publish && this.watched) {
            await this.start(publish);
        }
    }

    async command(command: 'back' | 'forward' | 'reload' | 'stop', ignoreCache = false): Promise<void> {
        this.update({ loading: command !== 'stop', error: null });
        try {
            if (command === 'back') {
                await this.travel(-1);
            } else if (command === 'forward') {
                await this.travel(1);
            } else if (command === 'reload' && !ignoreCache) {
                await this.enqueuePage(() => this.page.reload());
            } else if (command === 'reload') {
                await this.enqueueCdp('Page.reload', { ignoreCache: true });
            } else {
                await this.enqueueCdp('Page.stopLoading');
                this.update({ loading: false });
            }
        } catch (error) {
            this.update({ loading: false });

            throw error;
        }
    }

    /*
     * Over CDP, since `goBack` and `goForward` of Bun 1.5.0 never settle for a page Chrome restores from
     * its back/forward cache, and every later call on the page waits behind them.
     */
    private async travel(step: -1 | 1): Promise<void> {
        const entry = historyEntry(await this.enqueueCdp<NavigationHistory>('Page.getNavigationHistory'), step);

        if (entry === null) {
            this.update({ loading: false });

            return;
        }

        await this.enqueueCdp('Page.navigateToHistoryEntry', { entryId: entry.id });
        // A step within one document, such as a route of a single page app, reports no navigation.
        await this.refreshPage(entry.url);
        await this.refreshHistory();
    }

    async input(input: BrowserInput): Promise<void> {
        if (input.kind === 'text') {
            await this.enqueuePage(() => this.page.type(input.text));
            return;
        }
        if (input.kind === 'wheel') {
            await this.enqueueCdp('Input.dispatchMouseEvent', {
                type: 'mouseWheel',
                x: input.x,
                y: input.y,
                deltaX: input.deltaX,
                deltaY: input.deltaY,
                modifiers: input.modifiers ?? 0
            });
            return;
        }
        if (input.kind === 'pointer') {
            await this.enqueueCdp('Input.dispatchMouseEvent', {
                type: input.phase === 'down' ? 'mousePressed' : input.phase === 'up' ? 'mouseReleased' : 'mouseMoved',
                x: input.x,
                y: input.y,
                button: input.button ?? 'none',
                buttons: input.buttons ?? 0,
                clickCount: input.phase === 'move' ? 0 : (input.clickCount ?? 1),
                modifiers: input.modifiers ?? 0
            });
            return;
        }
        await this.enqueueCdp('Input.dispatchKeyEvent', keyEventOf(input));
    }

    async start(publish: PublishFrame): Promise<void> {
        this.watched = true;
        this.publish = publish;
        if (this.streaming) {
            return;
        }
        await this.enqueueCdp('Page.enable');
        await this.enqueueCdp('Page.startScreencast', {
            format: 'jpeg',
            quality: JPEG_QUALITY,
            maxWidth: Math.round(this.width * this.deviceScaleFactor),
            maxHeight: Math.round(this.height * this.deviceScaleFactor),
            everyNthFrame: 1
        });
        this.streaming = true;
        // A stop that came in before this line found nothing streaming yet.
        if (!this.watched) {
            await this.stopScreencast();
        }
    }

    async stop(): Promise<void> {
        this.watched = false;
        await this.stopScreencast();
    }

    private async stopScreencast(): Promise<void> {
        this.publish = null;
        if (!this.streaming) {
            return;
        }
        this.streaming = false;
        await bestEffort('enqueueCdp', this.enqueueCdp('Page.stopScreencast'));
    }

    close(): void {
        clearTimeout(this.errorsTimer ?? undefined);
        this.publish = null;
        this.page.close();
    }

    private emitFrame(publish: PublishFrame, data: Uint8Array, width: number, height: number): void {
        this.sequence = (this.sequence + 1) >>> 0;
        publish({ sequence: this.sequence, width, height, data });
    }

    private captureHighDensityFrame(publish: PublishFrame, screencastSessionId: number): void {
        if (this.capturingHighDensityFrame) {
            void bestEffort('enqueueCdp', this.enqueueCdp('Page.screencastFrameAck', { sessionId: screencastSessionId }));
            return;
        }
        this.capturingHighDensityFrame = true;
        const width = Math.round(this.width * this.deviceScaleFactor);
        const height = Math.round(this.height * this.deviceScaleFactor);
        // Chrome's screencast stays at 1x DPR; captureScreenshot preserves the emulated DPR.
        void bestEffort(
            'capture a high density frame',
            this.enqueuePage(async () => {
                await this.page.cdp('Page.screencastFrameAck', { sessionId: screencastSessionId });
                return this.page.cdp<CapturedFrame>('Page.captureScreenshot', {
                    format: 'jpeg',
                    quality: JPEG_QUALITY,
                    fromSurface: true,
                    captureBeyondViewport: false
                });
            }).then((captured) => {
                if (this.publish === publish) {
                    this.emitFrame(publish, Buffer.from(captured.data, 'base64'), width, height);
                }
            })
        ).finally(() => {
            this.capturingHighDensityFrame = false;
        });
    }

    private enqueueCdp<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T> {
        return this.enqueuePage(() => this.page.cdp<T>(method, params));
    }

    private enqueuePage<T>(operation: () => Promise<T>): Promise<T> {
        const next = this.pageTail.then(operation);
        this.pageTail = next.catch(() => undefined);
        return next;
    }

    private async refreshHistory(): Promise<void> {
        try {
            const history = await this.enqueueCdp<NavigationHistory>('Page.getNavigationHistory');
            this.update({ canGoBack: historyEntry(history, -1) !== null, canGoForward: historyEntry(history, 1) !== null });
        } catch {
            this.state = { ...this.state, canGoBack: false, canGoForward: false };
        }
    }

    private update(patch: Partial<BrowserInfo>): void {
        this.state = { ...this.state, ...patch };
        this.changed(this.info());
    }

    private async currentUrl(fallback: string): Promise<string> {
        const value = await this.enqueuePage(() => this.page.evaluate<unknown>(LOCATION_EXPRESSION)).catch(() => null);
        if (typeof value !== 'string') {
            return fallback;
        }
        try {
            return addressOf(value);
        } catch {
            return fallback;
        }
    }

    /* Asked of the page: `title` of Bun's WebView keeps the one of the page before it when Chrome restores a page from its back/forward cache. */
    private async currentTitle(): Promise<string> {
        const value = await this.enqueuePage(() => this.page.evaluate<unknown>(TITLE_EXPRESSION)).catch(() => null);

        return typeof value === 'string' ? value : (this.page.title ?? '');
    }

    /* Keeps the address that failed and why, which a reload reports only on Chrome's own page. */
    private async readFailure(): Promise<void> {
        const text = this.state.error === null ? await this.enqueuePage(() => this.page.evaluate<unknown>(PAGE_TEXT_EXPRESSION)).catch(() => null) : null;

        if (this.state.error === null) {
            const name = typeof text === 'string' ? /\bERR_[A-Z_]+/.exec(text)?.[0] : undefined;
            this.update({ loading: false, error: `net::${name ?? 'ERR_FAILED'}` });
        }
    }

    private async refreshPage(fallbackUrl: string): Promise<void> {
        const [url, title] = await Promise.all([this.currentUrl(fallbackUrl), this.currentTitle()]);
        this.update({ url, title, loading: this.page.loading });
        void this.refreshHistory();
        void this.refreshFavicon();
    }

    private async refreshFavicon(): Promise<void> {
        const url = this.state.url;
        const address = await this.enqueuePage(() => this.page.evaluate<unknown>(FAVICON_ADDRESS_EXPRESSION)).catch(() => null);
        this.faviconAddress = typeof address === 'string' ? address : null;
        const favicon = validFavicon(await this.enqueuePage(() => this.page.evaluate(FAVICON_EXPRESSION)).catch(() => null));
        if (this.state.url !== url || this.state.favicon === favicon) {
            return;
        }
        this.update({ favicon });
    }
}

export class BrowserManager {
    private readonly sessions = new Map<string, BrowserSession>();
    private readonly sinks = new LiveSinks();
    private readonly frames: FrameFanout;
    private readonly unregisterStreams = new Map<string, () => void>();
    readonly streams: LiveStreamHub;
    private readonly createPage: BrowserPageFactory;

    constructor(streams: LiveStreamHub, createPage: BrowserPageFactory) {
        this.streams = streams;
        this.createPage = createPage;
        this.frames = new FrameFanout(streams, this.sinks);
    }

    static withBun(home: string, streams: LiveStreamHub): BrowserManager {
        const profile = join(home, 'browser');
        return new BrowserManager(
            streams,
            (width, height, console) =>
                new Bun.WebView({
                    backend: { type: 'chrome', url: false },
                    headless: true,
                    width,
                    height,
                    console,
                    dataStore: { directory: profile }
                }) as BrowserPage
        );
    }

    subscribe(clientId: string, sink: LiveSink): () => void {
        return this.sinks.subscribe(clientId, sink);
    }

    async open(
        browserId: string,
        clientId: string,
        url: string,
        width: number,
        height: number,
        stream: 'http' | 'events' = 'http',
        deviceScaleFactor = 1,
        binary = false
    ): Promise<BrowserInfo> {
        const key = sessionKey(browserId, clientId);
        let session = this.sessions.get(key);
        if (!session) {
            let page: BrowserPage;
            try {
                page = this.createPage(width, height, (type, ...args) => this.sessions.get(key)?.console(type, args));
            } catch (error) {
                throw new BrowserError('browser-unavailable', error instanceof Error ? error.message : 'Headless Chrome is not available');
            }
            session = new BrowserSession(browserId, clientId, `browser:${randomUUID()}`, page, width, height, (info) => this.broadcast(session!, info));
            this.sessions.set(key, session);
            this.unregisterStreams.set(key, this.streams.register(session.streamId, session));
            await session.prepare();
            await session.navigate(url);
        } else {
            session.attached = true;
            if (session.info().url === 'about:blank' && addressOf(url) !== 'about:blank') {
                await session.navigate(url);
            }
        }
        await session.resize(width, height, deviceScaleFactor);
        if (stream === 'events') {
            const events = (frame: LiveStreamFrame): LiveEvent =>
                binary
                    ? { event: 'browser.frame', payload: frameHeader(browserId, frame), bytes: frame.data }
                    : { event: 'browser.frame', payload: { ...frameHeader(browserId, frame), data: Buffer.from(frame.data).toString('base64') } };
            await this.frames.start(browserId, session.streamId, clientId, events);
        } else {
            this.frames.stop(browserId, clientId);
        }
        return session.info();
    }

    /*
     * The text of a page this machine has open under that node, for an agent a line into it lets read.
     * Null when it could not be read and when no client opened one here, which on a desktop is the usual answer:
     * that shell draws the page itself.
     */
    async text(browserId: string): Promise<string | null> {
        return (await this.sessionOf(browserId)?.text()) ?? null;
    }

    /*
     * Where the page this machine runs under that node goes next, for an agent that has a line into
     * it. Null when this machine runs none, which in the desktop shell is the usual answer: the page
     * lives in the client there, and `BrowserPages` asks that client instead.
     */
    async drive(browserId: string, action: BrowserDriveAction): Promise<BrowserInfo | null> {
        const session = this.sessionOf(browserId);
        if (!session) {
            return null;
        }
        if (action.kind === 'go') {
            await session.navigate(action.url);
        } else if (action.kind === 'reload') {
            await session.command('reload', action.ignoreCache);
        } else if (action.kind === 'back' || action.kind === 'forward' || action.kind === 'stop') {
            await session.command(action.kind);
        }
        return session.info();
    }

    /* What the page of this client put on its console since it loaded; null when it has none here. */
    errorsFor(browserId: string, clientId: string): PageErrors | null {
        return this.sessions.get(sessionKey(browserId, clientId))?.pageErrors() ?? null;
    }

    /* The same for an agent, which reads the page `text` reads. */
    pageErrors(browserId: string): PageErrors | null {
        return this.sessionOf(browserId)?.pageErrors() ?? null;
    }

    /* A png of the page this machine runs under that node; null when it runs none. */
    async capture(browserId: string): Promise<Uint8Array | null> {
        return (await this.sessionOf(browserId)?.capture()) ?? null;
    }

    /* Every client has a page of its own under a node; an agent reads and drives the one that was opened first. */
    private sessionOf(browserId: string): BrowserSession | undefined {
        return [...this.sessions.values()].find((candidate) => candidate.id === browserId);
    }

    /* For a client that lost the picture of a page that stands still. */
    resendFrame(browserId: string, clientId: string): void {
        this.frames.resend(browserId, clientId);
    }

    detach(browserId: string, clientId: string): void {
        const session = this.sessions.get(sessionKey(browserId, clientId));

        if (session) {
            session.attached = false;
        }

        this.frames.stop(browserId, clientId);
    }

    detachAll(clientId: string): void {
        for (const [key, session] of [...this.sessions]) {
            if (session.clientId === clientId) {
                this.destroy(key, session);
            }
        }
    }

    async navigate(browserId: string, clientId: string, url: string): Promise<BrowserInfo> {
        const session = this.require(browserId, clientId);
        await session.navigate(url);
        return session.info();
    }

    async command(browserId: string, clientId: string, command: 'back' | 'forward' | 'reload' | 'stop', ignoreCache?: boolean): Promise<BrowserInfo> {
        const session = this.require(browserId, clientId);
        await session.command(command, ignoreCache);
        return session.info();
    }

    async resize(browserId: string, clientId: string, width: number, height: number, deviceScaleFactor = 1): Promise<void> {
        await this.require(browserId, clientId).resize(width, height, deviceScaleFactor);
    }

    async input(browserId: string, clientId: string, input: BrowserInput): Promise<void> {
        await this.require(browserId, clientId).input(input);
    }

    kill(browserId: string, clientId: string): void {
        const key = sessionKey(browserId, clientId);
        const session = this.sessions.get(key);
        if (session) {
            this.destroy(key, session);
        }
    }

    closeAll(): void {
        for (const [key, session] of [...this.sessions]) {
            this.destroy(key, session);
        }
    }

    private require(browserId: string, clientId: string): BrowserSession {
        const session = this.sessions.get(sessionKey(browserId, clientId));
        if (!session) {
            throw new BrowserError('browser-not-found', 'This browser page is not running');
        }
        return session;
    }

    private broadcast(session: BrowserSession, info: BrowserInfo): void {
        if (session.attached) {
            this.sinks.to(session.clientId, { event: 'browser.status', payload: info });
        }
    }

    private destroy(key: string, session: BrowserSession): void {
        this.sessions.delete(key);
        this.frames.stop(session.id, session.clientId);
        this.unregisterStreams.get(key)?.();
        this.unregisterStreams.delete(key);
        session.close();
    }
}

function sessionKey(browserId: string, clientId: string): string {
    return streamKeyOf(clientId, browserId);
}

function frameHeader(browserId: string, frame: LiveStreamFrame): LiveFrameHeader<'browser.frame'> {
    return { browserId, sequence: frame.sequence, width: frame.width, height: frame.height };
}
