import type { Clock } from '@adecore/agents/coordination';
import type { BrowserStep } from '@ruimte/actions';
import type { BrowserRunSession } from '@ruimte/contracts';
import { bestEffort } from '../best-effort.ts';
import type { AddressGate } from './address-gate.ts';
import type { BrowserProcess, EngineName } from './page-driver.ts';
import type { PageName } from './page-names.ts';
import { RunPage } from './run-page.ts';

/* Why a session is over, in the code and words its agent reads. */
export const ENDINGS = {
    closed: 'The session ended with its close step',
    stopped: 'The person stopped this session. Ask before you open another',
    idle: 'The session ended after 10 minutes without a call',
    crashed: 'The browser ended by itself; start a new session with url',
    off: 'A person turned agent browsers off on this machine',
    gone: 'The session ended with its chat'
} as const;
export type Ending = keyof typeof ENDINGS;

interface RunSessionOptions {
    id: string;
    nodeId: string;
    names: readonly PageName[];
    gate: AddressGate;
    clock: Clock;
    launch(engine: EngineName, crashed: () => void, signal: AbortSignal): Promise<BrowserProcess | null>;
    changed(): void;
    /* Its close step was reached and none of its pages runs any more. */
    closes(session: RunSession): void;
    ended(session: RunSession, ending: Ending): void;
    writeShot(name: string, image: Uint8Array): Promise<string>;
}

/* What an address looks like in a card and an answer: its host and path, since a query may hold a token. */
function shortAddress(url: string): string | null {
    const parsed = URL.parse(url);
    return parsed === null || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
        ? null
        : `${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`;
}

/* The pages one agent opened together, in one process per browser, until it closes them or somebody ends them. */
export class RunSession {
    readonly id: string;
    readonly nodeId: string;
    readonly gate: AddressGate;
    readonly pages: readonly RunPage[];
    readonly startedAt: number;
    /* Resolves when the session is over. */
    readonly over: Promise<Ending>;
    private readonly options: RunSessionOptions;
    private settleOver: (ending: Ending) => void = () => undefined;
    private readonly browsers = new Map<EngineName, Promise<BrowserProcess | null>>();
    private readonly stopping = new AbortController();
    /* Per call that ends in a close step, the pages that still have to get there. */
    private closers: Set<RunPage>[] = [];
    private ending: Ending | null = null;
    private paused = false;
    private resumers: Array<() => void> = [];
    private fullAddress: string | null = null;

    constructor(options: RunSessionOptions) {
        this.options = options;
        this.id = options.id;
        this.nodeId = options.nodeId;
        this.gate = options.gate;
        this.startedAt = options.clock.now();
        this.over = new Promise((resolve) => {
            this.settleOver = resolve;
        });
        this.pages = options.names.map(
            (name) =>
                new RunPage(name, {
                    clock: options.clock,
                    held: () => this.gate.asking,
                    unpaused: () => this.unpaused(),
                    changed: () => this.changed(),
                    through: (page) => this.through(page),
                    address: (url) => this.arrived(url),
                    writeShot: (page, image) => options.writeShot(`${this.id}-${page}`, image)
                })
        );
    }

    get address(): string | null {
        return this.fullAddress;
    }

    get ended(): Ending | null {
        return this.ending;
    }

    get isPaused(): boolean {
        return this.paused;
    }

    wire(): BrowserRunSession {
        return {
            sessionId: this.id,
            nodeId: this.nodeId,
            address: this.fullAddress === null ? null : shortAddress(this.fullAddress),
            paused: this.paused,
            busy: this.pages.some((page) => page.busy),
            startedAt: this.startedAt,
            pages: this.pages.map((page) => page.wire())
        };
    }

    begin(pages: readonly RunPage[], url: string | null, steps: readonly BrowserStep[]): void {
        if (url !== null) {
            this.fullAddress = url;
        }
        const usable = pages.filter((page) => page.usable);
        if (steps.at(-1)?.do === 'close' && usable.length > 0) {
            this.closers.push(new Set(usable));
        }
        for (const page of usable) {
            page.begin(this.launched(page.name.browser), url, steps);
        }
    }

    pause(): void {
        this.paused = true;
        this.changed();
    }

    resume(): void {
        this.paused = false;
        this.release();
        this.changed();
    }

    /* Ends its browsers at once, whatever they were at. Resolves when their processes and profiles are gone. */
    async end(ending: Ending): Promise<void> {
        if (this.ending === null) {
            this.ending = ending;
            for (const page of this.pages) {
                page.end(ending, ENDINGS[ending]);
            }
            this.release();
            this.gate.retire();
            this.stopping.abort();
            this.options.ended(this, ending);
            this.settleOver(ending);
        }
        await Promise.all(
            [...this.browsers.values()].map((starting) =>
                bestEffort(
                    'browser',
                    starting.then((browser) => browser?.close())
                )
            )
        );
    }

    private launched(engine: EngineName): Promise<BrowserProcess | null> {
        const running = this.browsers.get(engine);
        if (running !== undefined) {
            return running;
        }
        const starting = this.options.launch(engine, () => this.crashed(engine), this.stopping.signal);
        this.browsers.set(engine, starting);
        // Every page that waits for it hears the failure itself; a next call tries again.
        starting.catch(() => this.browsers.delete(engine));
        return starting;
    }

    /* A browser that ended by itself takes its own pages along, and the session only when no other browser is left. */
    private crashed(engine: EngineName): void {
        if (!this.pages.some((page) => page.name.browser !== engine && page.usable)) {
            void this.end('crashed');
            return;
        }
        this.browsers.delete(engine);
        for (const page of this.pages) {
            if (page.name.browser === engine) {
                page.lose('This browser ended by itself; the next call starts it again, so begin with a go step');
            }
        }
    }

    /*
     * A page that failed before the close step takes that call off the list, so its agent can look at what went wrong.
     * What a later call does on a page changes nothing for the ones before it.
     */
    private through(page: RunPage): void {
        const got = page.reached || !page.usable;
        this.closers = this.closers.filter((waiting) => got || !waiting.has(page));
        for (const waiting of this.closers) {
            waiting.delete(page);
        }
        if (this.ending === null && this.closers.some((waiting) => waiting.size === 0) && !this.pages.some((other) => other.busy)) {
            this.options.closes(this);
        }
    }

    private arrived(url: string): void {
        if (this.fullAddress !== url && shortAddress(url) !== null) {
            this.fullAddress = url;
            this.changed();
        }
    }

    private changed(): void {
        if (this.ending === null) {
            this.options.changed();
        }
    }

    private unpaused(): Promise<void> {
        return this.paused && this.ending === null ? new Promise((resolve) => this.resumers.push(resolve)) : Promise.resolve();
    }

    private release(): void {
        for (const resume of this.resumers.splice(0)) {
            resume();
        }
    }
}
