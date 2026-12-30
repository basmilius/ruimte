import type { LiveStreamFrame } from '@ruimte/contracts';
import { bestEffort } from '../../best-effort.ts';
import { consoleLine, thrownLine } from '../../browser/page-console.ts';
import { errorText } from '../../error-text.ts';
import type { AddressRefusal, NetworkGate } from '../address-gate.ts';
import { editOnKeyScript, missingEdit } from '../edit-keys.ts';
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
import { insertTextScript } from '../page-script.ts';
import { openProxies, refusedLoad, type SessionProxies } from '../session-proxies.ts';
import { filmStills } from '../still-film.ts';
import { valueOf, type BidiConnection, type RemoteValue } from './bidi.ts';
import { webDriverKey } from './keys.ts';
import { socksProxy, startFirefox, type FirefoxProcess } from './process.ts';

const FILM_QUALITY = 0.8;
/* The longest page one picture takes, the same as in the other browsers. */
const FULL_MAX_HEIGHT = 16_000;
/* How long the page that replaced a load may take to come. */
const REPLACED_LIMIT_MS = 5_000;
/* The command key of this platform, whose chords Firefox makes its edits of: Meta on a Mac, else Control. */
const EDIT_MODIFIER = process.platform === 'darwin' ? 4 : 2;
const BUTTONS = { left: 0, middle: 1, right: 2 } as const;

interface HeldRequest {
    intercepts?: string[];
    /* The page or frame it is for. */
    context: string | null;
    navigation: string | null;
    request: { request: string; url: string };
}

interface LogEntry {
    type: string;
    level: string;
    text: string | null;
    method?: string;
    args?: RemoteValue[];
}

interface Evaluated {
    type: 'success' | 'exception';
    result?: RemoteValue;
    exceptionDetails?: { text: string };
}

/* The words of a load that failed: `NS_ERROR_UNKNOWN_HOST` becomes `unknown host`. */
export function loadError(text: string): string {
    if (/proxyConnectFailure|connectionFailure|NS_ERROR_(?:CONNECTION_REFUSED|PROXY|NET_RESET|UNKNOWN_HOST|UNKNOWN_PROXY)|netReset|dnsNotFound/i.test(text)) {
        return 'Nothing answers at that address';
    }
    return text
        .replace(/^unknown error: /, '')
        .replace(/^Error: /, '')
        .replace(/^NS_ERROR_/, '')
        .replaceAll('_', ' ')
        .toLowerCase();
}

class FirefoxPage implements PageDriver {
    private readonly bidi: BidiConnection;
    private readonly network: NetworkGate;
    private readonly context: string;
    private readonly userContext: string;
    private readonly size: PageSize;
    private readonly events: PageEvents;
    private closing = false;
    private held = false;
    /* The turns between holding requests and letting them go, one after the other. */
    private turning: Promise<void> = Promise.resolve();
    private intercept: { id: string; subscription: string } | null = null;
    /* Why the document of the navigation on its way was refused, wherever its redirects led. */
    private refused: AddressRefusal | null = null;
    /* How many documents came. */
    private arrivals = 0;
    /* The last navigation that turned into a download. */
    private download: string | null = null;

    constructor(bidi: BidiConnection, network: NetworkGate, ids: { context: string; userContext: string }, size: PageSize, events: PageEvents) {
        this.bidi = bidi;
        this.network = network;
        this.context = ids.context;
        this.userContext = ids.userContext;
        this.size = size;
        this.events = events;
    }

    async prepare(): Promise<void> {
        const hear = <T>(method: string, listener: (params: T) => void): void => {
            this.bidi.on(this.context, method, listener);
        };
        hear<LogEntry>('log.entryAdded', (entry) => this.log(entry));
        hear<{ type: string; message: string }>('browsingContext.userPromptOpened', ({ type, message }) => this.events.dialog(type, message));
        hear<{ url: string }>('browsingContext.navigationCommitted', ({ url }) => {
            this.arrivals += 1;
            this.events.moved(url);
        });
        hear<{ url: string }>('browsingContext.fragmentNavigated', ({ url }) => this.events.moved(url));
        hear<{ url: string }>('browsingContext.historyUpdated', ({ url }) => this.events.moved(url));
        hear<{ navigation: string | null }>('browsingContext.downloadWillBegin', ({ navigation }) => {
            this.download = navigation;
        });
        hear('browsingContext.contextDestroyed', () => {
            if (!this.closing) {
                this.events.gone('The page closed itself or crashed');
            }
        });
        this.bidi.on<HeldRequest>('*', 'network.beforeRequestSent', (held) => {
            if (this.intercept !== null && held.intercepts?.includes(this.intercept.id) === true) {
                void this.answer(held);
            }
        });
        const { width, height } = this.size;
        await this.bidi.send('browsingContext.setViewport', { context: this.context, viewport: { width, height }, devicePixelRatio: 1 });
        await this.hold();
    }

    async navigate(url: string): Promise<void> {
        await this.hold();
        this.refused = null;
        // With nothing held the proxy alone would refuse a port of Ruimte, and Firefox tries one that refuses for ten seconds.
        const refused = this.network.open ? await this.network.request(url) : null;
        if (refused !== null) {
            throw refusedLoad(refused);
        }
        const before = this.arrivals;
        let navigation: string | null;
        try {
            ({ navigation } = await this.bidi.send<{ navigation: string | null }>('browsingContext.navigate', { context: this.context, url, wait: 'none' }));
        } catch (e) {
            const text = errorText(e);
            // Aborted is an answer with nothing to show, or a load the page itself replaced, which still brings a page.
            if (this.refused === null && text.includes('NS_BINDING_ABORTED')) {
                if (await this.arrivesAfter(before)) {
                    return;
                }
                throw noPage();
            }
            throw this.loadProblem(url, text);
        }
        if (navigation !== null && navigation === this.download) {
            throw noPage();
        }
    }

    async evaluate<T>(expression: string): Promise<T> {
        const { type, result, exceptionDetails } = await this.bidi.send<Evaluated>('script.evaluate', {
            expression,
            target: { context: this.context },
            awaitPromise: true,
            userActivation: true
        });
        if (type === 'exception' || result === undefined) {
            throw new ScriptError(exceptionDetails?.text.split('\n', 1)[0] ?? 'The script threw');
        }
        return valueOf(result) as T;
    }

    async input(input: PageInput): Promise<void> {
        await this.hold();
        switch (input.kind) {
            case 'move':
                await this.pointer([{ type: 'pointerMove', x: Math.round(input.x), y: Math.round(input.y) }]);
                return;
            case 'click': {
                // Firefox counts a double click only when its presses come in one call.
                const button = BUTTONS[input.button];
                const once = [
                    { type: 'pointerDown', button },
                    { type: 'pointerUp', button }
                ];
                await this.pointer([
                    { type: 'pointerMove', x: Math.round(input.x), y: Math.round(input.y) },
                    ...Array.from({ length: input.count }, () => once).flat()
                ]);
                return;
            }
            case 'wheel':
                await this.perform({
                    type: 'wheel',
                    id: 'wheel',
                    actions: [{ type: 'scroll', x: Math.round(input.x), y: Math.round(input.y), deltaX: 0, deltaY: Math.round(input.deltaY) }]
                });
                return;
            case 'key': {
                const value = webDriverKey(input.key);
                const edit = missingEdit(input, EDIT_MODIFIER);
                if (edit !== null) {
                    await this.evaluate(editOnKeyScript(edit));
                }
                await this.perform({ type: 'key', id: 'keyboard', actions: [{ type: input.phase === 'down' ? 'keyDown' : 'keyUp', value }] });
                return;
            }
            case 'text':
                await this.evaluate(insertTextScript(input.text));
        }
    }

    async capture({ full }: CaptureOptions): Promise<Uint8Array> {
        return this.picture({ type: 'image/png' }, full ? await this.wholePage() : {});
    }

    async film(width: number, publish: (frame: LiveStreamFrame) => void): Promise<() => Promise<void>> {
        return filmStills(() => this.picture({ type: 'image/jpeg', quality: FILM_QUALITY }, {}), this.size, width, publish);
    }

    async close(): Promise<void> {
        this.closing = true;
        await bestEffort('page', this.bidi.send('browser.removeUserContext', { userContext: this.userContext }));
    }

    private log({ type, level, text, method, args = [] }: LogEntry): void {
        const plain = args.every(({ type: kind }) => ['string', 'number', 'boolean', 'null', 'undefined', 'bigint'].includes(kind));
        const line =
            type === 'console'
                ? consoleLine(method ?? level, plain ? args.map((arg) => valueOf(arg)) : [text ?? ''])
                : level === 'error'
                  ? thrownLine({ exceptionDetails: { exception: { description: text ?? '' } } })
                  : null;
        if (line !== null) {
            this.events.console(line.level, line.text);
        }
    }

    private async arrivesAfter(arrivals: number): Promise<boolean> {
        const until = performance.now() + REPLACED_LIMIT_MS;
        while (this.arrivals === arrivals && performance.now() < until) {
            await Bun.sleep(50);
        }
        return this.arrivals !== arrivals;
    }

    private pointer(actions: readonly Readonly<Record<string, unknown>>[]): Promise<unknown> {
        return this.perform({ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions });
    }

    private perform(source: Readonly<Record<string, unknown>>): Promise<unknown> {
        return this.bidi.send('input.performActions', { context: this.context, actions: [source] });
    }

    private async picture(format: Readonly<Record<string, unknown>>, part: Readonly<Record<string, unknown>>): Promise<Uint8Array> {
        const { data } = await this.bidi.send<{ data: string }>('browsingContext.captureScreenshot', { context: this.context, format, ...part });
        return Buffer.from(data, 'base64');
    }

    private async wholePage(): Promise<Record<string, unknown>> {
        const [width, height] = await this.evaluate<[number, number]>('[document.documentElement.scrollWidth, document.documentElement.scrollHeight]');
        return { origin: 'document', clip: { type: 'box', x: 0, y: 0, width, height: Math.min(height, FULL_MAX_HEIGHT) } };
    }

    /* Has Firefox hand its requests over while a public address still needs the person, and let go of them once it does not. */
    private hold(): Promise<void> {
        const needed = !this.network.open;
        if (needed !== this.held) {
            this.held = needed;
            this.turning = this.turning.then(() => (needed ? this.takeRequests() : this.letRequestsGo()));
        }
        return this.turning;
    }

    private async takeRequests(): Promise<void> {
        const { subscription } = await this.bidi.send<{ subscription: string }>('session.subscribe', {
            events: ['network.beforeRequestSent'],
            contexts: [this.context]
        });
        const { intercept: id } = await this.bidi.send<{ intercept: string }>('network.addIntercept', {
            phases: ['beforeRequestSent'],
            contexts: [this.context]
        });
        this.intercept = { id, subscription };
    }

    private async letRequestsGo(): Promise<void> {
        if (this.intercept === null) {
            return;
        }
        const { id, subscription } = this.intercept;
        await this.bidi.send('network.removeIntercept', { intercept: id });
        await this.bidi.send('session.unsubscribe', { subscriptions: [subscription] });
        this.intercept = null;
    }

    private async answer({ request: { request, url }, context, navigation }: HeldRequest): Promise<void> {
        const refusal = await this.network.request(url);
        if (refusal !== null && navigation !== null && context === this.context) {
            this.refused = refusal;
        }
        if (refusal !== null) {
            this.events.blocked(url, refusal);
        }
        await bestEffort('request', this.bidi.send(refusal === null ? 'network.continueRequest' : 'network.failRequest', { request }));
    }

    private loadProblem(url: string, text: string): StepProblem {
        // What the browser did not hold, the proxy refused, which only says that it did not connect.
        const refused = this.refused ?? (this.network.refusal(url) === 'ruimte' ? 'ruimte' : null);
        return refused === null ? new StepProblem('load-failed', loadError(text)) : refusedLoad(refused);
    }
}

class FirefoxBrowser implements BrowserProcess {
    private readonly process: FirefoxProcess;
    private readonly network: NetworkGate;
    private readonly proxies: SessionProxies;

    constructor(process: FirefoxProcess, network: NetworkGate, proxies: SessionProxies) {
        this.process = process;
        this.network = network;
        this.proxies = proxies;
    }

    /* Every page gets a user context of its own, so two pages share no cookies and no storage. */
    async page(size: PageSize, events: PageEvents): Promise<PageDriver> {
        const { bidi } = this.process.connection;
        const { userContext } = await bidi.send<{ userContext: string }>('browser.createUserContext', { proxy: socksProxy(this.proxies.pages) });
        await bidi.send('browser.setDownloadBehavior', { downloadBehavior: { type: 'denied' }, userContexts: [userContext] });
        // A window of its own: a tab behind another is hidden, and its timers and pictures stand still.
        const { context } = await bidi.send<{ context: string }>('browsingContext.create', { type: 'window', userContext });
        const page = new FirefoxPage(bidi, this.network, { context, userContext }, size, events);
        await page.prepare();
        return page;
    }

    async close(): Promise<void> {
        await this.process.stop();
        this.proxies.release();
    }
}

/* Firefox in a process of its own per session, whose pages connect through the session's gate and which itself reaches nothing. */
export class FirefoxEngine implements BrowserEngine {
    private readonly find: () => string | null;

    constructor(find: () => string | null) {
        this.find = find;
    }

    async launch({ profile, network, crashed, signal }: LaunchOptions): Promise<BrowserProcess | null> {
        const path = this.find();
        if (path === null) {
            return null;
        }
        const proxies = await openProxies(network);
        try {
            const process = await startFirefox({
                path,
                profile,
                proxyPort: proxies.own,
                signal,
                crashed: () => {
                    proxies.release();
                    crashed();
                }
            });
            return new FirefoxBrowser(process, network, proxies);
        } catch (e) {
            proxies.release();
            throw e;
        }
    }
}
