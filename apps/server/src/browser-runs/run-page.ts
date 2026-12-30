import type { Clock } from '@adecore/agents/coordination';
import type { ActionOutput, BrowserStep } from '@ruimte/actions';
import type { BrowserRunPage } from '@ruimte/contracts';
import { errorText } from '../error-text.ts';
import type { AddressRefusal } from './address-gate.ts';
import { StepProblem, type BrowserProcess, type PageDriver, type PageEvents } from './page-driver.ts';
import type { PageName } from './page-names.ts';
import { StepRunner } from './step-runner.ts';

const MAX_CONSOLE_LINES = 20;
const MAX_LINE = 300;

export interface PageResult {
    page: string;
    step: number;
    kind: string;
    text: string;
}

export interface PageOutline {
    page: string;
    step: number;
    lines: string[];
}

export interface PageShot {
    page: string;
    path: string;
    asked: boolean;
}

/* What a page gathered since the last answer. */
export interface PageFindings {
    results: PageResult[];
    outlines: PageOutline[];
    shots: PageShot[];
}

export type PageRow = ActionOutput<'browser.run'>['pages'][number];

/* The session a page belongs to, as far as the page needs it. */
export interface PageHost {
    readonly clock: Clock;
    /* A request waits for the person, so no step loses time. */
    held(): boolean;
    /* Resolves when no person holds the session paused, before the next step. */
    unpaused(): Promise<void>;
    changed(): void;
    address(url: string): void;
    writeShot(page: string, image: Uint8Array): Promise<string>;
}

const REFUSAL_WORDS: Readonly<Record<AddressRefusal, string>> = {
    ruimte: 'Ruimte listens on that port',
    declined: 'the person said no to public addresses',
    unanswered: 'the person did not answer'
};

/*
 * One page of a session with what it is at. Its steps run on their own, apart from the call that
 * brought them, so a call that ran out of time leaves them going and the next one hears how it went.
 */
export class RunPage {
    readonly name: PageName;
    private readonly host: PageHost;
    private driver: PageDriver | null = null;
    private runner: StepRunner | null = null;
    private state: BrowserRunPage['state'] = 'starting';
    private loading = false;
    private done = 0;
    private total = 0;
    private problem: { code: string; message: string } | null = null;
    private title = '';
    private work: Promise<void> | null = null;
    private findings: PageFindings = { results: [], outlines: [], shots: [] };
    private consoleLines = 0;
    private readonly blocked = new Set<string>();
    private over: string | null = null;

    constructor(name: PageName, host: PageHost) {
        this.name = name;
        this.host = host;
    }

    get busy(): boolean {
        return this.work !== null;
    }

    /* The page can be driven and filmed; null while its browser starts, after it went and where there is none. */
    get live(): PageDriver | null {
        return this.driver;
    }

    get usable(): boolean {
        return this.state !== 'missing' && this.state !== 'unsupported' && this.over === null;
    }

    wire(): BrowserRunPage {
        const { id, browser, size } = this.name;
        return {
            id,
            browser,
            ...size,
            state: this.state,
            ...(this.loading ? { loading: true } : {}),
            done: this.done,
            total: this.total,
            ...(this.problem === null ? {} : { code: this.problem.code })
        };
    }

    row(waitingFor: { code: string; note: string } | null): PageRow {
        const { id } = this.name;
        // The step it is at, which is none while its address loads.
        const at = this.loading || this.state === 'starting' ? 0 : Math.min(this.done + 1, this.total);
        const count = { id, at, total: this.total };
        if (this.state === 'missing') {
            return { ...count, state: 'missing', code: null, note: 'This machine has no Chrome, Edge, Brave or Chromium' };
        }
        if (this.state === 'unsupported') {
            return { ...count, state: 'unsupported', code: null, note: 'This version of Ruimte runs only chrome' };
        }
        if (this.problem !== null) {
            return { ...count, state: 'failed', code: this.problem.code, note: this.problem.message };
        }
        if (this.busy) {
            const { code, note } = waitingFor ?? { code: 'working', note: this.loading ? 'loading the page' : 'still at that step' };
            return { ...count, state: 'waiting', code, note };
        }
        return { ...count, at: this.done, state: 'done', code: null, note: this.title };
    }

    without(state: 'missing' | 'unsupported'): void {
        this.state = state;
        this.host.changed();
    }

    /* Starts on the steps of a call. The page of a browser that still starts waits for it first. */
    begin(browser: Promise<BrowserProcess | null>, url: string | null, steps: readonly BrowserStep[]): void {
        this.done = 0;
        this.total = steps.length;
        this.problem = null;
        this.loading = url !== null;
        this.state = this.driver === null ? 'starting' : 'working';
        this.work = this.run(browser, url, steps).finally(() => {
            this.work = null;
            this.host.changed();
        });
        this.host.changed();
    }

    /* Resolves once the page is through its steps, or failed. */
    async settled(): Promise<void> {
        await this.work;
    }

    take(): PageFindings {
        const taken = this.findings;
        this.findings = { results: [], outlines: [], shots: [] };
        this.consoleLines = 0;
        this.blocked.clear();
        return taken;
    }

    /* The session ended under it. */
    end(code: string, message: string): void {
        if (this.over !== null) {
            return;
        }
        this.over = code;
        this.driver = null;
        if (this.busy) {
            this.fail(new StepProblem(code, message));
        }
    }

    private async run(browser: Promise<BrowserProcess | null>, url: string | null, steps: readonly BrowserStep[]): Promise<void> {
        let doing: BrowserStep | null = null;
        try {
            const runner = await this.open(browser);
            if (runner === null || this.over !== null) {
                return;
            }
            this.state = 'working';
            this.host.changed();
            if (url !== null) {
                await this.host.unpaused();
                await runner.go(url);
                this.loading = false;
                this.host.changed();
            }
            for (const step of steps) {
                await this.host.unpaused();
                if (this.over !== null) {
                    return;
                }
                doing = step;
                await runner.run(step);
                this.done += 1;
                this.host.changed();
            }
            this.title = (await runner.settle())?.title ?? '';
            this.state = 'idle';
        } catch (e) {
            // A session that ended says so itself; the command it cut off has nothing to add.
            if (this.over !== null) {
                return;
            }
            this.fail(e instanceof StepProblem ? e : new StepProblem('failed', `${doing?.do ?? 'Opening the page'} failed: ${errorText(e)}`));
            await this.photographFailure();
        }
    }

    private async open(starting: Promise<BrowserProcess | null>): Promise<StepRunner | null> {
        if (this.runner !== null) {
            return this.runner;
        }
        const browser = await starting;
        if (browser === null) {
            this.without('missing');
            return null;
        }
        const driver = await browser.page(this.name.size, this.events());
        if (this.over !== null) {
            return null;
        }
        this.driver = driver;
        this.runner = new StepRunner({
            driver,
            size: this.name.size,
            clock: this.host.clock,
            held: () => this.host.held(),
            report: {
                result: (kind, text) => this.result(kind, text),
                outline: (lines) => this.findings.outlines.push({ page: this.name.id, step: this.done + 1, lines }),
                shot: async (image) => {
                    this.findings.shots.push({ page: this.name.id, path: await this.host.writeShot(this.name.id, image), asked: true });
                },
                address: (address) => this.host.address(address)
            }
        });
        return this.runner;
    }

    private events(): PageEvents {
        return {
            console: (level, text) => {
                this.consoleLines += 1;
                if (this.consoleLines <= MAX_CONSOLE_LINES) {
                    this.result(level, text);
                }
            },
            dialog: (kind, text) => this.result('dialog', `${kind} "${text}" was ${kind === 'alert' || kind === 'beforeunload' ? 'accepted' : 'dismissed'}`),
            blocked: (url, why) => {
                const host = URL.parse(url)?.host ?? url;
                if (!this.blocked.has(host)) {
                    this.blocked.add(host);
                    this.result('blocked', `${host}: ${REFUSAL_WORDS[why]}`);
                }
            },
            gone: (why) => {
                this.driver = null;
                this.runner = null;
                this.fail(new StepProblem('crashed', why));
            }
        };
    }

    private result(kind: string, text: string): void {
        this.findings.results.push({ page: this.name.id, step: this.done + 1, kind, text: kind === 'eval' ? text : text.slice(0, MAX_LINE) });
    }

    private fail({ code, message }: StepProblem): void {
        this.problem = { code, message };
        this.state = 'failed';
        this.host.changed();
    }

    /* A failure comes with the picture of the page, unless nothing ever loaded on it. */
    private async photographFailure(): Promise<void> {
        const { driver } = this;
        if (driver === null || this.loading) {
            return;
        }
        try {
            this.findings.shots.push({
                page: this.name.id,
                path: await this.host.writeShot(this.name.id, await driver.capture({ full: false })),
                asked: false
            });
        } catch {
            // The failure itself is the answer; a page that takes no picture either adds nothing to it.
        }
    }
}
