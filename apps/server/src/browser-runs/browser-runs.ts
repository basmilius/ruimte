import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { CodedError } from '@adecore/agents';
import { ToolRefusal } from '@adecore/agents/context';
import type { Clock } from '@adecore/agents/coordination';
import type { ActionOutput, BrowserStep } from '@ruimte/actions';
import { agentAddressProblem, type BrowserRunControlAction, type BrowserRunStatus, type BrowserRunWatchPayload, type RuntimeMode } from '@ruimte/contracts';
import { homeFolder } from '@ruimte/service/home';
import { bestEffort } from '../best-effort.ts';
import { ClientSinks } from '../client-sinks.ts';
import type { NodeLifecycle } from '../node-lifecycle.ts';
import type { ProposalChats } from '../proposal-cards.ts';
import { AddressGate } from './address-gate.ts';
import { BrowserRunApprovals, type ChatPlace } from './approvals.ts';
import { BrowserRunFilms } from './films.ts';
import { shareOutlines } from './outlines.ts';
import type { BrowserRunSeam } from './page-driver.ts';
import { pageNames } from './page-names.ts';
import type { RunPage } from './run-page.ts';
import { ENDINGS, RunSession, type Ending } from './run-session.ts';

/* Agent CLIs end a tool call after about a minute whatever the server allows, so a call answers well before. */
export const CALL_BUDGET_MS = 45_000;
export const SESSION_IDLE_MS = 10 * 60_000;
export const MAX_SESSIONS_PER_AGENT = 2;
export const MAX_PAGES = 12;
/* What a page that is watched keeps after its close step, for the picture of its last step to reach the person. */
const LAST_PICTURE_MS = 300;
/* How many sessions that are over it remembers, to say why one is. */
const REMEMBERED = 50;

export interface BrowserRunInput {
    url: string | null;
    session: string | null;
    browsers: readonly string[] | null;
    steps: readonly BrowserStep[];
}

export type BrowserRunAnswer = ActionOutput<'browser.run'>;

interface BrowserRunsOptions {
    home: string;
    seam: BrowserRunSeam;
    clock: Clock;
    enabled(): boolean;
    deniedPorts(): readonly number[];
    modeOf(nodeId: string): RuntimeMode;
    describe(nodeId: string): Promise<ChatPlace>;
    chats: ProposalChats;
}

/* What the tool reaches the sessions through. */
export interface BrowserRunHost {
    readonly enabled: boolean;
    run(caller: string, input: BrowserRunInput): Promise<BrowserRunAnswer>;
}

function checkAddress(url: string, where: string): string {
    const problem = agentAddressProblem(url);
    if (problem !== null || url === 'about:blank') {
        throw new ToolRefusal('bad-url', `${where}: ${url} is not an http or https address, scheme and all`);
    }
    return url;
}

/*
 * The headless browsers agents run for their own work: every open session, its cards and who watches
 * it. A session belongs to the chat that opened it and outlives a turn, never its chat or the daemon.
 */
export class BrowserRuns implements BrowserRunHost {
    readonly films = new BrowserRunFilms();
    private readonly options: BrowserRunsOptions;
    private readonly sinks = new ClientSinks();
    private readonly approvals: BrowserRunApprovals;
    private readonly sessions = new Map<string, RunSession>();
    private readonly idle = new Map<string, unknown>();
    /* Sessions that are over, by id, so the agent hears why on its next call. */
    private readonly past = new Map<string, { session: RunSession; ending: Ending }>();
    private readonly closing = new Set<Promise<void>>();
    /* Sessions through their close step that stay a moment for who watches them. */
    private readonly leaving = new Map<string, Promise<void>>();
    private ready: Promise<void> | null = null;

    constructor(options: BrowserRunsOptions) {
        this.options = options;
        this.approvals = new BrowserRunApprovals({ clock: options.clock, chats: options.chats, changed: () => this.publish() });
    }

    get enabled(): boolean {
        return this.options.enabled();
    }

    subscribe(clientId: string, sink: Parameters<ClientSinks['subscribe']>[1]): () => void {
        return this.sinks.subscribe(clientId, sink);
    }

    /* A session goes with its chat. */
    follow(lifecycle: NodeLifecycle): void {
        lifecycle.on('closed', (nodeId) => void this.endOf(nodeId, 'gone'));
        lifecycle.on('exited', (nodeId) => void this.endOf(nodeId, 'gone'));
    }

    /* Clears up after a daemon that was killed; the first session waits for it. */
    start(): Promise<void> {
        this.ready ??= bestEffort('leftover browsers', this.options.seam.clearLeftovers(this.folder));
        return this.ready;
    }

    async run(caller: string, { url, session: sessionId, browsers, steps }: BrowserRunInput): Promise<BrowserRunAnswer> {
        if (!this.enabled) {
            throw new ToolRefusal('browsers-off', 'A person turned agent browsers off on this machine');
        }
        if (url !== null) {
            checkAddress(url, 'url');
        }
        steps.forEach((step, index) => {
            if (step.do === 'go') {
                checkAddress(step.url, `step ${index + 1}, go`);
            }
        });
        await this.start();
        const closed = sessionId !== null && url === null && steps.length === 0 ? this.untold(caller, sessionId) : null;
        if (closed !== null) {
            return { ...this.answer(closed, closed.pages), ended: true };
        }
        const session = sessionId === null ? this.open(caller, url, browsers) : this.sessionOf(caller, sessionId);
        const pages = sessionId === null || browsers === null ? session.pages : this.pagesOf(session, browsers);
        if (url !== null || steps.length > 0) {
            const busy = pages.filter((page) => page.busy);
            if (busy.length > 0) {
                throw new ToolRefusal('busy', `${busy.map((page) => page.name.id).join(', ')} still runs the steps of the last call`, [
                    `see\tbrowser_run with only session ${session.id}\twaits for it`
                ]);
            }
        }
        session.gate.recheck();
        if (session.gate.open) {
            this.approvals.drop(session.id);
        }
        this.approvals.touch(session.id);
        this.rest(session);
        if (url !== null || steps.length > 0) {
            session.begin(pages, url, steps);
        }
        await this.settled(session, pages);
        await this.leaving.get(session.id);
        this.rest(session);
        const answer = this.answer(session, pages);
        // A close step ended it already, and its process is gone before the answer says so. Without one browser that runs here there is nothing to go on with.
        if (session.ended === 'closed' || (sessionId === null && !session.pages.some((page) => page.usable))) {
            await this.end(session, 'closed');
        }
        return { ...answer, ended: session.ended !== null };
    }

    status(): BrowserRunStatus {
        return { sessions: [...this.sessions.values()].map((session) => session.wire()), approvals: this.approvals.list() };
    }

    async control(sessionId: string, action: BrowserRunControlAction): Promise<BrowserRunStatus> {
        const session = this.sessions.get(sessionId);
        if (session === undefined) {
            throw new CodedError('unknown-session', 'That browser session is over');
        }
        if (action === 'stop') {
            await this.end(session, 'stopped');
        } else if (action === 'pause') {
            session.pause();
        } else {
            session.resume();
        }
        return this.status();
    }

    answerApproval(requestId: string, allow: boolean): boolean {
        return this.approvals.answer(requestId, allow);
    }

    async watch(clientId: string, { watchId, sessionId, page, width }: BrowserRunWatchPayload): Promise<void> {
        const driver = this.sessions.get(sessionId)?.pages.find((candidate) => candidate.name.id === page)?.live ?? null;
        if (driver === null) {
            throw new CodedError('page-not-live', 'That page has no picture now');
        }
        await this.films.watch(clientId, watchId, { key: `${sessionId}/${page}`, driver }, width);
    }

    /* Ends every session: a person turned agent browsers off, or the daemon stops. */
    async endAll(ending: Ending): Promise<void> {
        await Promise.all([...this.sessions.values()].map((session) => this.end(session, ending)));
        await Promise.all(this.closing);
    }

    private get folder(): string {
        return homeFolder(this.options.home, 'browserRuns');
    }

    private open(caller: string, url: string | null, browsers: readonly string[] | null): RunSession {
        const own = [...this.sessions.values()].filter((session) => session.nodeId === caller);
        const listed = own.map((session) => `session\t${session.id}\t${session.address ?? ''}`);
        if (url === null) {
            throw new ToolRefusal('bad-arguments', 'browser_run needs url to start a session, or session to go on in one', listed);
        }
        const names = pageNames(browsers);
        if (own.length >= MAX_SESSIONS_PER_AGENT) {
            throw new ToolRefusal(
                'too-many-sessions',
                `You have ${own.length} sessions open, the most an agent gets; go on in one or end it with a close step`,
                listed
            );
        }
        const open = [...this.sessions.values()].flatMap((session) => session.pages).filter((page) => page.usable).length;
        if (open + names.length > MAX_PAGES) {
            throw new ToolRefusal('too-many-pages', `This machine runs at most ${MAX_PAGES} agent pages, and ${open} are open`);
        }
        const id = `s${randomUUID().slice(0, 6)}`;
        const gate = new AddressGate({
            resolve: (host) => this.options.seam.resolve(host),
            isLocal: (address) => this.options.seam.isLocal(address),
            deniedPorts: () => this.options.deniedPorts(),
            fullAccess: () => this.options.modeOf(caller) === 'full-access',
            ask: (host) =>
                this.approvals.ask({
                    sessionId: id,
                    nodeId: caller,
                    host,
                    describe: () => this.options.describe(caller),
                    settle: (outcome) => (outcome === 'lapsed' ? gate.lapsed() : gate.answered(outcome === 'allowed'))
                })
        });
        const session = new RunSession({
            id,
            nodeId: caller,
            names,
            gate,
            clock: this.options.clock,
            launch: (engine, crashed, signal) =>
                this.options.seam.engines[engine].launch({
                    // Never the folder of one before it, which a browser that crashed may still be clearing.
                    profile: join(this.folder, `${id}-${engine}-${randomUUID().slice(0, 6)}`),
                    network: gate,
                    crashed,
                    signal
                }),
            changed: () => this.publish(),
            closes: (through) => this.leave(through),
            ended: (over, ending) => this.forget(over, ending),
            writeShot: (name, image) => this.options.seam.writeShot(this.options.home, name, image)
        });
        this.sessions.set(id, session);
        return session;
    }

    /* A session its close step ended after the call that brought it had answered, so the agent has yet to hear how it went. */
    private untold(caller: string, id: string): RunSession | null {
        const past = this.past.get(id);
        return past?.ending === 'closed' && past.session.nodeId === caller && past.session.pages.some((page) => page.untold) ? past.session : null;
    }

    private sessionOf(caller: string, id: string): RunSession {
        const session = this.sessions.get(id);
        if (session?.nodeId === caller) {
            return session;
        }
        const past = this.past.get(id);
        if (past?.session.nodeId === caller) {
            throw new ToolRefusal(past.ending === 'closed' ? 'ended' : past.ending, ENDINGS[past.ending]);
        }
        throw new ToolRefusal('unknown-session', `${id} is no session of yours; browser_run with url starts one`, [
            ...[...this.sessions.values()].filter((candidate) => candidate.nodeId === caller).map((own) => `session\t${own.id}\t${own.address ?? ''}`)
        ]);
    }

    private pagesOf(session: RunSession, ids: readonly string[]): RunPage[] {
        return [...new Set(ids)].map((id) => {
            const page = session.pages.find((candidate) => candidate.name.id === id);
            if (page === undefined) {
                throw new ToolRefusal('unknown-page', `${session.id} has no page ${id}`, [`pages\t${session.pages.map((own) => own.name.id).join('\t')}`]);
            }
            return page;
        });
    }

    /* Until the pages are through, the session is over or the call has to answer. */
    private async settled(session: RunSession, pages: readonly RunPage[]): Promise<void> {
        const { clock } = this.options;
        let timer: unknown;
        const late = new Promise<void>((resolve) => {
            timer = clock.setTimeout(resolve, CALL_BUDGET_MS);
        });
        await Promise.race([Promise.all(pages.map((page) => page.settled())), session.over, late]);
        clock.clearTimeout(timer);
    }

    private answer(session: RunSession, pages: readonly RunPage[]): Omit<BrowserRunAnswer, 'ended'> {
        const waitingFor = session.gate.asking
            ? { code: 'awaiting-approval', note: 'the person has not answered whether this session may reach public addresses; call again with only session' }
            : session.isPaused
              ? { code: 'paused', note: 'the person paused this session; call again with only session' }
              : null;
        const rows = pages.map((page) => page.row(waitingFor));
        const found = pages.map((page) => page.take());
        return {
            session: session.id,
            address: session.address,
            pages: rows,
            results: found.flatMap((findings) => findings.results),
            looks: shareOutlines(found.flatMap((findings) => findings.outlines)),
            shots: found.flatMap((findings) => findings.shots)
        };
    }

    /* Starts the ten minutes over, which end the session when no call comes. */
    private rest(session: RunSession): void {
        const { clock } = this.options;
        clock.clearTimeout(this.idle.get(session.id));
        if (session.ended === null) {
            this.idle.set(
                session.id,
                clock.setTimeout(() => void this.end(session, 'idle'), SESSION_IDLE_MS)
            );
        }
    }

    private async endOf(nodeId: string, ending: Ending): Promise<void> {
        await Promise.all([...this.sessions.values()].filter((session) => session.nodeId === nodeId).map((session) => this.end(session, ending)));
    }

    /* Ends a session that is through its close step: at once, or after the last picture when somebody watches. */
    private leave(session: RunSession): void {
        if (this.leaving.has(session.id)) {
            return;
        }
        if (!session.pages.some((page) => this.films.watched(`${session.id}/${page.name.id}`))) {
            void this.end(session, 'closed');
            return;
        }
        const { clock } = this.options;
        const picture = Promise.withResolvers<void>();
        const timer = clock.setTimeout(picture.resolve, LAST_PICTURE_MS);
        const left = Promise.race([picture.promise, session.over]).then(() => {
            clock.clearTimeout(timer);
            this.leaving.delete(session.id);
            void this.end(session, 'closed');
        });
        this.leaving.set(session.id, left);
    }

    private async end(session: RunSession, ending: Ending): Promise<void> {
        const closing = session.end(ending);
        this.closing.add(closing);
        await closing;
        this.closing.delete(closing);
    }

    private forget(session: RunSession, ending: Ending): void {
        this.options.clock.clearTimeout(this.idle.get(session.id));
        this.idle.delete(session.id);
        this.sessions.delete(session.id);
        this.approvals.drop(session.id);
        for (const page of session.pages) {
            this.films.end(`${session.id}/${page.name.id}`);
        }
        this.past.set(session.id, { session, ending });
        const oldest = this.past.keys().next().value;
        if (this.past.size > REMEMBERED && oldest !== undefined) {
            this.past.delete(oldest);
        }
        this.publish();
    }

    private publish(): void {
        this.sinks.emit({ event: 'browserRun.status', payload: this.status() });
    }
}
