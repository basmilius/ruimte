import type { LiveStreamFrame } from '@ruimte/contracts';
import { bestEffort } from '../../best-effort.ts';
import { keyEventOf } from '../../browser/key-event.ts';
import { browserLine, consoleLine, thrownLine, type BrowserLogEntry, type ThrownException } from '../../browser/page-console.ts';
import { errorText as wordsOf } from '../../error-text.ts';
import { reservedPorts } from '../../ports/reserved-ports.ts';
import { serveSocks, SOCKS_REPLY } from '../../visuals/socks-proxy.ts';
import type { AddressRefusal, NetworkGate } from '../address-gate.ts';
import {
    noPage,
    ScriptError,
    StepProblem,
    type BrowserEngine,
    type BrowserProcess,
    type CaptureOptions,
    type LaunchOptions,
    type PageDriver,
    type PageEvents,
    type PageInput,
    type PageSize
} from '../page-driver.ts';
import type { CdpConnection, CdpParams } from './cdp.ts';
import { startChrome, type ChromeProcess } from './process.ts';

/* At most ten pictures a second: Chrome draws the next once the last is acknowledged. */
const FRAME_INTERVAL_MS = 100;
const JPEG_QUALITY = 70;
/* The tallest picture asked for, so a narrow page is drawn as wide as its viewer wants. */
const FRAME_MAX_HEIGHT = 4096;
/* How often a page that is drawn at the size of its window is told its own size again. */
const RESIZE_TRIES = 5;
/* A page between two documents takes no camera; it is asked again this often, 50 ms apart. */
const CAMERA_TRIES = 40;
/* The longest page one picture takes; past this Chrome runs out of texture. */
const FULL_MAX_HEIGHT = 16_000;

/* How long the page that replaced a load may take to come. */
const REPLACED_LIMIT_MS = 5_000;

const REFUSED_LOAD = {
    ruimte: ['ruimte-port', 'Ruimte listens on that port, and an agent browser never opens it'],
    declined: ['declined', 'The person said no to public addresses for this session'],
    unanswered: ['declined', 'The person did not let this session reach public addresses']
} as const satisfies Record<AddressRefusal, readonly [string, string]>;

interface Evaluated {
    result: { value?: unknown };
    exceptionDetails?: { text: string; exception?: { description?: string; value?: unknown } };
}

interface Paused {
    requestId: string;
    request: { url: string };
    resourceType: string;
    frameId: string;
}

interface ScreencastFrame {
    data: string;
    metadata: { deviceWidth: number; deviceHeight: number };
    sessionId: number;
}

/* The size of a JPEG, read from its frame header: Chrome says the size of the page and not of the picture. */
export function jpegSize(data: Uint8Array): PageSize | null {
    let at = 2;
    while (at + 8 < data.length) {
        if (data[at] !== 0xff) {
            return null;
        }
        const marker = data[at + 1]!;
        // A start of frame, apart from the tables that sit between them.
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
            return { height: (data[at + 5]! << 8) | data[at + 6]!, width: (data[at + 7]! << 8) | data[at + 8]! };
        }
        at += 2 + ((data[at + 2]! << 8) | data[at + 3]!);
    }
    return null;
}

/* The words of a load that failed: `net::ERR_CONNECTION_REFUSED` becomes `connection refused`. */
export function loadError(text: string): string {
    if (/ERR_SOCKS_CONNECTION/.test(text)) {
        return 'Nothing answers at that address';
    }
    return text
        .replace(/^net::ERR_/, '')
        .replaceAll('_', ' ')
        .toLowerCase();
}

/* Whether a picture is of the whole page and nothing else, give or take the pixel lost in scaling. */
function sameShape(picture: PageSize, page: PageSize): boolean {
    return Math.abs(picture.height - (picture.width * page.height) / page.width) <= 3;
}

class ChromePage implements PageDriver {
    private readonly connection: CdpConnection;
    private readonly network: NetworkGate;
    private readonly targetId: string;
    private readonly contextId: string;
    private readonly session: string;
    private readonly events: PageEvents;
    private size: PageSize | null = null;
    private holding = false;
    /* Why the document of the navigation on its way was refused, wherever its redirects led. */
    private refused: AddressRefusal | null = null;
    /* How many documents came. */
    private arrivals = 0;

    constructor(connection: CdpConnection, network: NetworkGate, ids: { targetId: string; contextId: string; session: string }, events: PageEvents) {
        this.connection = connection;
        this.network = network;
        this.targetId = ids.targetId;
        this.contextId = ids.contextId;
        this.session = ids.session;
        this.events = events;
    }

    async prepare(size: PageSize): Promise<void> {
        this.size = size;
        const hear = <T>(method: string, listener: (params: T) => void): void => {
            this.connection.on(this.session, method, listener);
        };
        const tell = (line: { level: 'error' | 'warning'; text: string } | null): void => {
            if (line !== null) {
                this.events.console(line.level, line.text);
            }
        };
        hear<{ type: string; args: Array<{ value?: unknown; description?: string }> }>('Runtime.consoleAPICalled', ({ type, args }) =>
            tell(
                consoleLine(
                    type,
                    args.map((arg) => arg.value ?? arg)
                )
            )
        );
        hear<ThrownException>('Runtime.exceptionThrown', (thrown) => tell(thrownLine(thrown)));
        hear<BrowserLogEntry>('Log.entryAdded', (entry) => tell(browserLine(entry)));
        hear<{ type: string; message: string }>('Page.javascriptDialogOpening', ({ type, message }) => {
            // An alert and leaving the page go on; a question gets the answer that changes nothing.
            void bestEffort('dialog', this.cdp('Page.handleJavaScriptDialog', { accept: type === 'alert' || type === 'beforeunload' }));
            this.events.dialog(type, message);
        });
        hear<{ url: string }>('Page.windowOpen', ({ url }) => void bestEffort('window', this.cdp('Page.navigate', { url })));
        hear<{ frame: { parentId?: string; url: string } }>('Page.frameNavigated', ({ frame }) => {
            if (frame.parentId === undefined) {
                this.arrivals += 1;
                this.events.moved(frame.url);
            }
        });
        hear<{ frameId: string; url: string }>('Page.navigatedWithinDocument', ({ frameId, url }) => {
            // A page's own frame has the id of its target.
            if (frameId === this.targetId) {
                this.events.moved(url);
            }
        });
        hear<Paused>('Fetch.requestPaused', (paused) => void this.answer(paused));
        hear('Inspector.targetCrashed', () => this.events.gone('The page crashed'));
        await Promise.all([
            this.cdp('Page.enable'),
            this.cdp('Runtime.enable'),
            this.cdp('Log.enable'),
            this.resize(size),
            // A page starts in the background, where it paints no frame and no field has the focus.
            this.cdp('Emulation.setFocusEmulationEnabled', { enabled: true }),
            // Uploads are off: a file field opens nothing.
            this.cdp('Page.setInterceptFileChooserDialog', { enabled: true }),
            this.hold()
        ]);
    }

    async navigate(url: string): Promise<void> {
        await this.hold();
        this.refused = null;
        const before = this.arrivals;
        const { errorText, isDownload } = await this.cdp<{ errorText?: string; isDownload?: boolean }>('Page.navigate', { url });
        if (errorText === undefined) {
            return;
        }
        if (errorText !== 'net::ERR_ABORTED') {
            throw this.loadProblem(url, errorText);
        }
        // Aborted is an answer with nothing to show, or a load the page itself replaced, which still brings a page.
        if (isDownload === true || !(await this.arrivesAfter(before))) {
            throw noPage();
        }
    }

    async evaluate<T>(expression: string): Promise<T> {
        const { result, exceptionDetails } = await this.cdp<Evaluated>('Runtime.evaluate', {
            expression,
            awaitPromise: true,
            returnByValue: true,
            userGesture: true
        });
        if (exceptionDetails !== undefined) {
            const { exception, text } = exceptionDetails;
            throw new ScriptError(exception?.description?.split('\n', 1)[0] ?? (exception?.value === undefined ? text : String(exception.value)));
        }
        return result.value as T;
    }

    async input(input: PageInput): Promise<void> {
        await this.hold();
        switch (input.kind) {
            case 'move':
                await this.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: input.x, y: input.y });
                return;
            case 'press':
            case 'release':
                await this.cdp('Input.dispatchMouseEvent', {
                    type: input.kind === 'press' ? 'mousePressed' : 'mouseReleased',
                    x: input.x,
                    y: input.y,
                    button: input.button,
                    clickCount: input.count
                });
                return;
            case 'wheel':
                await this.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: input.x, y: input.y, deltaX: 0, deltaY: input.deltaY });
                return;
            case 'key':
                await this.cdp('Input.dispatchKeyEvent', keyEventOf(input));
                return;
            case 'text':
                await this.cdp('Input.insertText', { text: input.text });
        }
    }

    async capture({ full }: CaptureOptions): Promise<Uint8Array> {
        const { data } = await this.cdp<{ data: string }>('Page.captureScreenshot', { format: 'png', ...(full ? await this.wholePage() : {}) });
        return Buffer.from(data, 'base64');
    }

    /*
     * Films over a protocol session of its own, so a picture on its way never waits in line with a
     * step. Each frame is acknowledged after the interval, which is what holds Chrome to its rate.
     */
    async film(width: number, publish: (frame: LiveStreamFrame) => void): Promise<() => Promise<void>> {
        const { sessionId: film } = await this.connection.send<{ sessionId: string }>('Target.attachToTarget', { targetId: this.targetId, flatten: true });
        let sequence = 0;
        let tries = 0;
        const timers = new Set<ReturnType<typeof setTimeout>>();
        const unhear = this.connection.on<ScreencastFrame>(film, 'Page.screencastFrame', ({ data, sessionId }) => {
            const timer = setTimeout(() => {
                timers.delete(timer);
                void bestEffort('ack', this.connection.send('Page.screencastFrameAck', { sessionId }, film));
            }, FRAME_INTERVAL_MS);
            timers.add(timer);
            const picture = Buffer.from(data, 'base64');
            const size = jpegSize(picture);
            // Now and then Chrome draws a new page at the size of its window, and then keeps to it until something changes.
            if (size !== null && this.size !== null && !sameShape(size, this.size) && tries < RESIZE_TRIES) {
                tries += 1;
                void bestEffort('size', this.resize(this.size));
                return;
            }
            if (size !== null) {
                sequence += 1;
                publish({ sequence, ...size, data: picture });
            }
        });
        await this.startCamera(film, width);
        return async () => {
            unhear();
            for (const timer of timers) {
                clearTimeout(timer);
            }
            await bestEffort('film', this.connection.send('Target.detachFromTarget', { sessionId: film }));
        };
    }

    async close(): Promise<void> {
        await bestEffort('page', this.connection.send('Target.disposeBrowserContext', { browserContextId: this.contextId }));
    }

    private async arrivesAfter(arrivals: number): Promise<boolean> {
        const until = performance.now() + REPLACED_LIMIT_MS;
        while (this.arrivals === arrivals && performance.now() < until) {
            await Bun.sleep(50);
        }
        return this.arrivals !== arrivals;
    }

    private async startCamera(film: string, width: number): Promise<void> {
        for (let i = 1; ; i++) {
            try {
                await this.connection.send(
                    'Page.startScreencast',
                    { format: 'jpeg', quality: JPEG_QUALITY, maxWidth: width, maxHeight: FRAME_MAX_HEIGHT, everyNthFrame: 1 },
                    film
                );
                return;
            } catch (e) {
                if (i >= CAMERA_TRIES || !wordsOf(e).includes('active page')) {
                    throw e;
                }
                await Bun.sleep(50);
            }
        }
    }

    private resize({ width, height }: PageSize): Promise<unknown> {
        return this.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    }

    private cdp<T = unknown>(method: string, params: CdpParams = {}): Promise<T> {
        return this.connection.send<T>(method, params, this.session);
    }

    private async wholePage(): Promise<CdpParams> {
        const { cssContentSize } = await this.cdp<{ cssContentSize: PageSize }>('Page.getLayoutMetrics');
        return {
            captureBeyondViewport: true,
            clip: { x: 0, y: 0, width: cssContentSize.width, height: Math.min(cssContentSize.height, FULL_MAX_HEIGHT), scale: 1 }
        };
    }

    /* Has Chrome hand its requests over while a public address still needs the person, and let go of them once it does not. */
    private async hold(): Promise<void> {
        const needed = !this.network.open;
        if (needed === this.holding) {
            return;
        }
        this.holding = needed;
        await this.cdp(needed ? 'Fetch.enable' : 'Fetch.disable', needed ? { patterns: [{ urlPattern: '*', requestStage: 'Request' }] } : {});
    }

    private async answer({ requestId, request, resourceType, frameId }: Paused): Promise<void> {
        const refusal = await this.network.request(request.url);
        if (refusal !== null && resourceType === 'Document' && frameId === this.targetId) {
            this.refused = refusal;
        }
        if (refusal !== null) {
            this.events.blocked(request.url, refusal);
        }
        await bestEffort(
            'request',
            refusal === null ? this.cdp('Fetch.continueRequest', { requestId }) : this.cdp('Fetch.failRequest', { requestId, errorReason: 'AccessDenied' })
        );
    }

    private loadProblem(url: string, text: string): StepProblem {
        // What the browser did not hold, the proxy refused, which only says that it did not connect.
        const refused = this.refused ?? (text.includes('ERR_SOCKS_CONNECTION') ? this.network.refusal(url) : null);
        if (refused === null || (this.refused === null && refused !== 'ruimte')) {
            return new StepProblem('load-failed', loadError(text));
        }
        const [code, message] = REFUSED_LOAD[refused];
        return new StepProblem(code, message);
    }
}

class ChromeBrowser implements BrowserProcess {
    private readonly process: ChromeProcess;
    private readonly network: NetworkGate;
    private readonly proxyPort: number;
    private readonly release: () => void;

    constructor(process: ChromeProcess, network: NetworkGate, proxyPort: number, release: () => void) {
        this.process = process;
        this.network = network;
        this.proxyPort = proxyPort;
        this.release = release;
    }

    /* Every page gets a context of its own, so two pages share no cookies and no storage. */
    async page(size: PageSize, events: PageEvents): Promise<PageDriver> {
        const { connection } = this.process;
        const { browserContextId: contextId } = await connection.send<{ browserContextId: string }>('Target.createBrowserContext', {
            disposeOnDetach: true,
            proxyServer: `socks5://127.0.0.1:${this.proxyPort}`,
            // Chrome goes to loopback past any proxy unless this takes that rule away.
            proxyBypassList: '<-loopback>'
        });
        await connection.send('Browser.setDownloadBehavior', { behavior: 'deny', browserContextId: contextId });
        const { targetId } = await connection.send<{ targetId: string }>('Target.createTarget', {
            url: 'about:blank',
            browserContextId: contextId,
            ...size
        });
        const { sessionId } = await connection.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
        const page = new ChromePage(connection, this.network, { targetId, contextId, session: sessionId }, events);
        await page.prepare(size);
        return page;
    }

    async close(): Promise<void> {
        await this.process.stop();
        this.release();
    }
}

/* Chrome, or a browser built on it, in a process of its own per session, whose pages connect through the session's gate and which itself reaches nothing. */
export class ChromeEngine implements BrowserEngine {
    private readonly find: () => string | null;

    constructor(find: () => string | null) {
        this.find = find;
    }

    async launch({ profile, network, crashed, signal }: LaunchOptions): Promise<BrowserProcess | null> {
        const path = this.find();
        if (path === null) {
            return null;
        }
        const nothing = (): void => undefined;
        const pages = await serveSocks((request) => network.connect(request), nothing);
        // Chrome looks for updates and more by itself, which no agent asked for and no person should be asked about.
        const own = await serveSocks(async () => ({ reply: SOCKS_REPLY.notAllowed }), nothing);
        const unreserve = [pages, own].map(({ port }) => reservedPorts.reserve(port));
        const release = (): void => {
            [pages, own].forEach((proxy) => proxy.close());
            unreserve.forEach((free) => free());
        };
        try {
            const process = await startChrome({
                path,
                profile,
                proxyPort: own.port,
                signal,
                crashed: () => {
                    release();
                    crashed();
                }
            });
            return new ChromeBrowser(process, network, pages.port, release);
        } catch (e) {
            release();
            throw e;
        }
    }
}
