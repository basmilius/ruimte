import { isIPv6 } from 'node:net';
import type { LiveStreamFrame } from '@ruimte/contracts';
import { bestEffort } from '../../best-effort.ts';
import { consoleLine, thrownLine } from '../../browser/page-console.ts';
import { errorText } from '../../error-text.ts';
import { SOCKS_REPLY, type SocksRequest } from '../../visuals/socks-proxy.ts';
import type { AddressRefusal, NetworkGate } from '../address-gate.ts';
import type { RunningBrowser } from '../browser-process.ts';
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
import { openProxy, refusedLoad } from '../session-proxies.ts';
import { filmStills } from '../still-film.ts';
import { HelperError, startWebkit, type HelperConnection } from './helper.ts';

/* The longest page one picture takes, the same as in the other browsers. */
const FULL_MAX_HEIGHT = 16_000;
/* How long the page that replaced a load may take to come. */
const REPLACED_LIMIT_MS = 5_000;

interface Said {
    type: 'error' | 'warn' | 'thrown';
    args: Array<{ value?: unknown; description?: string }>;
}

class WebkitPage implements PageDriver {
    private readonly helper: HelperConnection;
    private readonly network: NetworkGate;
    private readonly id: string;
    private readonly size: PageSize;
    private readonly events: PageEvents;
    /* Brings the ports Ruimte listens on now to the rules of the browser. */
    private readonly closePorts: () => Promise<void>;
    private release: () => void = () => undefined;
    /* Why the document of the navigation on its way was refused, wherever its redirects led. */
    private refused: AddressRefusal | null = null;
    /* How many documents came. */
    private arrivals = 0;

    constructor(helper: HelperConnection, network: NetworkGate, id: string, size: PageSize, events: PageEvents, closePorts: () => Promise<void>) {
        this.helper = helper;
        this.network = network;
        this.id = id;
        this.size = size;
        this.events = events;
        this.closePorts = closePorts;
    }

    async prepare(): Promise<void> {
        const hear = <T>(method: string, listener: (params: T) => void): void => {
            this.helper.on(this.id, method, listener);
        };
        hear<{ url: string }>('moved', ({ url }) => this.events.moved(url));
        hear('arrived', () => {
            this.arrivals += 1;
        });
        hear<{ decision: number; url: string; main: boolean }>('loads', (load) => void this.decide(load));
        hear<{ kind: string; text: string }>('dialog', ({ kind, text }) => this.events.dialog(kind, text));
        hear<Said>('said', (said) => this.said(said));
        hear('gone', () => this.events.gone('The page crashed'));
        const proxy = await openProxy((request) => this.connect(request));
        this.release = proxy.release;
        await this.closePorts();
        await this.command('open', { ...this.size, proxyPort: proxy.port });
    }

    async navigate(url: string): Promise<void> {
        await this.closePorts();
        this.refused = null;
        const before = this.arrivals;
        try {
            await this.command('navigate', { url });
        } catch (e) {
            const code = e instanceof HelperError ? e.code : 'load';
            if (this.refused !== null) {
                throw refusedLoad(this.refused);
            }
            if (code === 'cancelled' && (await this.arrivesAfter(before))) {
                return;
            }
            throw code === 'no-page' || code === 'cancelled' ? noPage() : new StepProblem('load-failed', errorText(e));
        }
    }

    async evaluate<T>(expression: string): Promise<T> {
        try {
            const json = await this.command<string | null>('evaluate', { script: expression });
            return (json === null ? undefined : JSON.parse(json)) as T;
        } catch (e) {
            throw e instanceof HelperError && e.code === 'script' ? new ScriptError(e.message) : e;
        }
    }

    async input(input: PageInput): Promise<void> {
        await this.closePorts();
        switch (input.kind) {
            case 'move':
                await this.command('move', { x: input.x, y: input.y });
                return;
            case 'click':
                await this.command('click', { x: input.x, y: input.y, button: input.button, count: input.count });
                return;
            case 'wheel':
                await this.command('scroll', { x: input.x, y: input.y, deltaY: input.deltaY });
                return;
            case 'key': {
                // WebKit leaves every edit to the menu of its app, and the helper has none.
                const edit = missingEdit(input, 0);
                if (edit !== null) {
                    await this.evaluate(editOnKeyScript(edit));
                }
                await this.command('key', { key: input.key, code: input.code, down: input.phase === 'down', modifiers: input.modifiers ?? 0 });
                return;
            }
            case 'text':
                await this.evaluate(insertTextScript(input.text));
        }
    }

    async capture({ full }: CaptureOptions): Promise<Uint8Array> {
        const height = full ? Math.min(await this.evaluate<number>('document.documentElement.scrollHeight'), FULL_MAX_HEIGHT) : null;
        return this.picture({ jpeg: false, height });
    }

    async film(width: number, publish: (frame: LiveStreamFrame) => void): Promise<() => Promise<void>> {
        return filmStills(() => this.picture({ jpeg: true, height: null }), this.size, width, publish);
    }

    async close(): Promise<void> {
        await bestEffort('page', this.command('close'));
        this.release();
    }

    private command<T = unknown>(method: string, params: Readonly<Record<string, unknown>> = {}): Promise<T> {
        return this.helper.send<T>(method, { page: this.id, ...params });
    }

    private async picture(options: { jpeg: boolean; height: number | null }): Promise<Uint8Array> {
        return Buffer.from(await this.command<string>('picture', options), 'base64');
    }

    private said({ type, args }: Said): void {
        const values = args.map((arg) => (arg.description === undefined ? arg.value : arg));
        const line =
            type === 'thrown'
                ? thrownLine({ exceptionDetails: { exception: { description: args[0]?.description ?? String(args[0]?.value) } } })
                : consoleLine(type, values);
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

    /* WebKit asks before it loads a document, a redirect included. */
    private async decide({ decision, url, main }: { decision: number; url: string; main: boolean }): Promise<void> {
        const refusal = await this.network.request(url);
        if (refusal !== null && main) {
            this.refused = refusal;
        }
        if (refusal !== null) {
            this.events.blocked(url, refusal);
        }
        await bestEffort('load', this.command('decide', { decision, allow: refusal === null }));
    }

    /* Everything but a document shows itself only once it connects, so that is where it waits for the person. */
    private async connect(request: SocksRequest): ReturnType<NetworkGate['connect']> {
        const url = `http://${isIPv6(request.host) ? `[${request.host}]` : request.host}:${request.port}/`;
        const refusal = await this.network.request(url);
        if (refusal !== null) {
            this.events.blocked(url, refusal);
            return { reply: SOCKS_REPLY.notAllowed };
        }
        return this.network.connect(request);
    }
}

class WebkitBrowser implements BrowserProcess {
    private readonly process: RunningBrowser<HelperConnection>;
    private readonly network: NetworkGate;
    private readonly pages: WebkitPage[] = [];
    /* The ports the rules hold now. */
    private closed: string;

    constructor(process: RunningBrowser<HelperConnection>, network: NetworkGate, ports: readonly number[]) {
        this.process = process;
        this.network = network;
        this.closed = ports.join();
    }

    async page(size: PageSize, events: PageEvents): Promise<PageDriver> {
        const page = new WebkitPage(this.process.connection, this.network, `page-${this.pages.length + 1}`, size, events, () => this.closePorts());
        this.pages.push(page);
        await page.prepare();
        return page;
    }

    async close(): Promise<void> {
        await Promise.all(this.pages.map((page) => page.close()));
        await this.process.stop();
    }

    private async closePorts(): Promise<void> {
        const ports = this.network.closedPorts;
        const now = ports.join();
        if (now !== this.closed) {
            this.closed = now;
            await this.process.connection.send('refuse', { ports });
        }
    }
}

/* WebKit as macOS brings it, in a helper of its own per session (`apps/webkit-pages`). */
export class WebkitEngine implements BrowserEngine {
    private readonly find: () => string | null;

    constructor(find: () => string | null) {
        this.find = find;
    }

    async launch({ profile, network, crashed, signal }: LaunchOptions): Promise<BrowserProcess | null> {
        const path = this.find();
        if (path === null) {
            return null;
        }
        const ports = network.closedPorts;
        return new WebkitBrowser(await startWebkit({ path, profile, ports, crashed, signal }), network, ports);
    }
}
