import type { LiveStreamFrame } from '@ruimte/contracts';
import { isLocalAddress } from '../visuals/local-address.ts';
import {
    StepProblem,
    type BrowserEngine,
    type BrowserProcess,
    type BrowserRunSeam,
    type EngineName,
    type LaunchOptions,
    type PageDriver,
    type PageEvents,
    type PageInput,
    type PageSize
} from './page-driver.ts';
import type { FieldChange, Found, PageQuestion, PageState } from './page-script.ts';

/* What a fake page answers a question with; undefined falls back on a page where everything is there. */
export type FakeAnswer = (question: PageQuestion, page: FakePage) => unknown;

const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47);

function questionOf(expression: string): PageQuestion | null {
    const start = expression.lastIndexOf('})({"op":');
    return start < 0 ? null : (JSON.parse(expression.slice(start + 3, -1)) as PageQuestion);
}

/* A page without a browser: it goes where it is sent, through the session's gate as a real one does, and answers the page script. */
export class FakePage implements PageDriver {
    readonly inputs: PageInput[] = [];
    readonly navigated: string[] = [];
    readonly scripts: string[] = [];
    readonly captures: boolean[] = [];
    films = 0;
    filming = new Set<(frame: LiveStreamFrame) => void>();
    url = 'about:blank';
    documents = 0;
    closed = false;
    readonly size: PageSize;
    readonly events: PageEvents;
    private readonly browser: FakeBrowser;

    constructor(size: PageSize, events: PageEvents, browser: FakeBrowser) {
        this.size = size;
        this.events = events;
        this.browser = browser;
    }

    async navigate(url: string): Promise<void> {
        this.navigated.push(url);
        for (let next: string | undefined = url; next !== undefined; next = this.browser.site.redirects[next]) {
            const refusal = await this.browser.options.network.request(next);
            if (refusal !== null) {
                throw new StepProblem(refusal === 'ruimte' ? 'ruimte-port' : 'declined', next);
            }
            this.url = next;
        }
        if (this.browser.site.unreachable.has(this.url)) {
            throw new StepProblem('load-failed', 'connection refused');
        }
        this.documents += 1;
        this.events.moved(this.url);
    }

    async evaluate<T>(expression: string): Promise<T> {
        const question = questionOf(expression);
        if (question === null) {
            this.scripts.push(expression);
            return this.browser.site.script(expression) as T;
        }
        return (this.browser.site.answer(question, this) ?? this.usual(question)) as T;
    }

    async input(input: PageInput): Promise<void> {
        this.inputs.push(input);
    }

    async capture({ full }: { full: boolean }): Promise<Uint8Array> {
        this.captures.push(full);
        return PNG;
    }

    async film(_width: number, publish: (frame: LiveStreamFrame) => void): Promise<() => Promise<void>> {
        this.films += 1;
        this.filming.add(publish);
        return async () => {
            this.filming.delete(publish);
        };
    }

    async close(): Promise<void> {
        this.closed = true;
    }

    private usual(question: PageQuestion): PageState | Found | FieldChange | boolean | string[] {
        switch (question.op) {
            case 'state':
                return { url: this.url, title: 'Welcome', ready: 'complete', document: this.documents, canGoBack: this.documents > 1 };
            case 'any':
            case 'edge':
                return true;
            case 'look':
                return ['{"role":"heading","name":"Welcome"}'];
            case 'value':
                return { state: 'ok', value: this.inputs.findLast((input) => input.kind === 'text')?.text ?? '' };
            case 'set':
            case 'select':
                return { state: 'ok', value: 'x' };
            default:
                return { state: 'ok', what: 'button "Sign in"', x: 10, y: 20, field: 'text' };
        }
    }
}

export class FakeBrowser implements BrowserProcess {
    readonly pages: FakePage[] = [];
    closed = false;
    readonly engine: EngineName;
    readonly options: LaunchOptions;
    readonly site: FakeBrowsers;

    constructor(engine: EngineName, options: LaunchOptions, site: FakeBrowsers) {
        this.engine = engine;
        this.options = options;
        this.site = site;
    }

    async page(size: PageSize, events: PageEvents): Promise<PageDriver> {
        const page = new FakePage(size, events, this);
        this.pages.push(page);
        return page;
    }

    async close(): Promise<void> {
        this.closed = true;
    }
}

/* The browsers of a test, whose pages answer what the test says. No process, no socket and no name lookup. */
export class FakeBrowsers {
    readonly launched: FakeBrowser[] = [];
    readonly cleared: string[] = [];
    readonly installed = new Set<EngineName>(['chrome', 'firefox']);
    /* A browser that never comes up, until it is told to stop. */
    hangs = false;
    /* What a lookup and a picture on its way to the disk wait for. */
    lookup: Promise<void> = Promise.resolve();
    disk: Promise<void> = Promise.resolve();
    redirects: Record<string, string> = {};
    readonly unreachable = new Set<string>();
    /* The addresses of the names a test uses. */
    names: Record<string, string[]> = { 'example.com': ['93.184.216.34'], 'dev.internal': ['10.0.0.4'], 'mixed.example': ['10.0.0.4', '93.184.216.34'] };
    answer: FakeAnswer = () => undefined;
    script: (expression: string) => unknown = () => undefined;

    readonly seam: BrowserRunSeam = {
        engines: { chrome: this.engine('chrome'), firefox: this.engine('firefox'), webkit: this.engine('webkit') },
        resolve: async (host) => {
            await this.lookup;
            const addresses = this.names[host];
            if (addresses === undefined) {
                throw new Error('ENOTFOUND');
            }
            return addresses;
        },
        isLocal: (address) => isLocalAddress(address, []),
        // At once: the clock of a test runs on while a disk writes.
        writeShot: async (home, name) => {
            await this.disk;
            return `${home}/${name}.png`;
        },
        clearLeftovers: async (folder) => {
            this.cleared.push(folder);
        }
    };

    get pages(): FakePage[] {
        return this.launched.flatMap((browser) => browser.pages);
    }

    private engine(name: EngineName): BrowserEngine {
        return {
            launch: async (options) => {
                if (!this.installed.has(name)) {
                    return null;
                }
                if (this.hangs) {
                    await new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('stopped'))));
                }
                const browser = new FakeBrowser(name, options, this);
                this.launched.push(browser);
                return browser;
            }
        };
    }
}
