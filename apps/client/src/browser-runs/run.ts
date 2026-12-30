import type { ToolRunStep } from '@adecore/agents-react';
import type { BrowserRunPage, BrowserRunSession } from '@ruimte/contracts';

type Call = Extract<ToolRunStep, { kind: 'call' }>;

const STEP_VERBS = ['click', 'fill', 'press', 'select', 'hover', 'scroll', 'go', 'back', 'reload', 'wait', 'eval', 'look', 'shot', 'close'] as const;
/*
 * `open` is the address a call starts at, `run` a call that got to no step at all, and `kept` a browser that stays open
 * since a page never came to the close step.
 */
export type RunVerb = (typeof STEP_VERBS)[number] | 'open' | 'run' | 'kept';

/* One thing the browser did, as a line of the card. */
export interface RunLine {
    verb: RunVerb;
    /* What it was aimed at; null when the step does not say, or when it would show typed text. */
    object: string | null;
    state: 'running' | 'done' | 'failed';
    code: string | null;
    /* The page it failed on, where others got past it; null when it is about all of them. */
    page: string | null;
}

export interface RunPage {
    id: string;
    /* The session it belongs to; null while the machine named none. */
    sessionId: string | null;
    state: BrowserRunPage['state'];
    done: number;
    total: number;
    /* The session is open and the page did not crash, so it can be watched. */
    live: boolean;
    /* Its address is not there yet, so a picture of it would be of an empty page. */
    loading: boolean;
}

/* What tells one page from another over the sessions of a run. */
export function pageKey({ sessionId, id }: Pick<RunPage, 'sessionId' | 'id'>): string {
    return `${sessionId ?? ''}/${id}`;
}

export interface BrowserRunView {
    /* The host and path of the page, without what a query may hold. */
    address: string | null;
    pages: RunPage[];
    /* The lines each call added, by its id; a call that only waited for the one before adds none. */
    lines: ReadonlyMap<string, RunLine[]>;
    /* What it is at now; null between two calls. */
    now: RunLine | null;
    /* How many steps failed on some page. */
    failed: number;
    /* The sessions of these calls that are open. */
    open: BrowserRunSession[];
    stopped: boolean;
}

interface Step {
    verb: RunVerb;
    object: string | null;
}

/* How far one page got with the steps of a call. */
interface Progress {
    id: string;
    /* The address is there; a page it never came to has done no step. */
    opened: boolean;
    done: number;
    total: number;
    state: BrowserRunPage['state'];
    code: string | null;
}

/* The steps of one call, which a later call with only the session goes on waiting for. */
interface Batch {
    id: string;
    session: string | null;
    opens: string | null;
    /* Where the pages were when it answered. */
    ended: string | null;
    steps: Step[];
    /* The pages the call named; null when it runs on all of the session. */
    named: readonly string[] | null;
    pages: Progress[];
    running: boolean;
    /* Why the call was refused before any page did something. */
    refused: string | null;
}

/* Ends that nobody did wrong: a person, a limit or the chat ended the session under its page. */
const ENDED = new Set(['stopped', 'off', 'gone', 'idle', 'ended']);
/* What a call that only waits hears of a session that ended under it, as the code its pages would have. */
const ENDED_UNDER: Readonly<Record<string, string>> = { stopped: 'stopped', off: 'off', 'browsers-off': 'off', idle: 'idle', gone: 'gone', crashed: 'crashed' };
/* Ends by the person, by Stop or by the switch. */
const STOPPED = new Set(['stopped', 'off']);
/* Refusals the agent goes on from by itself. */
const HELD = new Set(['busy', ...ENDED]);

const REFUSAL = /^refused[\t ]([a-z-]+)/m;
/* So short a text sits in half the words of a page, and hides nothing. */
const TELLING_CHARS = 3;

export function shortAddress(url: string): string | null {
    const parsed = URL.parse(url);

    return parsed === null || !parsed.protocol.startsWith('http') ? null : `${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`;
}

function textOf(value: unknown): string | null {
    return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/* A step as a person reads it. `typed` holds every text the calls of this card filled in, which none of its lines shows. */
function stepOf(raw: unknown, typed: readonly string[]): Step {
    const fields = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    const verb = STEP_VERBS.find((candidate) => candidate === fields.do) ?? 'run';

    return { verb, object: objectOf(verb, fields, typed) };
}

function objectOf(verb: RunVerb, fields: Record<string, unknown>, typed: readonly string[]): string | null {
    if (verb === 'go') {
        const url = textOf(fields.url);

        return url === null ? null : shortAddress(url);
    }

    // The label of a field is what the agent aimed at and never what it typed, unless it repeats that.
    const label = textOf(fields.label) ?? (verb === 'fill' || verb === 'select' ? textOf(fields.name) : null);
    const word = label ?? textOf(fields.name) ?? textOf(fields.text);
    const shown = word?.trim().toLowerCase() ?? '';
    const tells = typed.some((text) => shown === text || (text.length >= TELLING_CHARS && shown.includes(text)) || (label === null && text.includes(shown)));

    return shown === '' || tells ? null : word;
}

function typedBy(calls: readonly Call[]): string[] {
    return calls
        .flatMap(({ input }) => (Array.isArray(input.steps) ? input.steps : []))
        .flatMap((step: unknown) => {
            const value = typeof step === 'object' && step !== null ? textOf((step as { value?: unknown }).value) : null;

            return value === null ? [] : [value.trim().toLowerCase()];
        });
}

const ANSWERED: Readonly<Record<string, BrowserRunPage['state']>> = {
    done: 'idle',
    failed: 'failed',
    waiting: 'working',
    missing: 'missing',
    unsupported: 'unsupported'
};

/* `page`, its id, its state, and for one that runs `3/4` with a code when something is up. */
function answeredPage([, id, word, count, code]: readonly string[]): Progress[] {
    const state = ANSWERED[word ?? ''];

    if (id === undefined || state === undefined) {
        return [];
    }

    const [at = 0, total = 0] = (count ?? '').split('/').map((part) => Number(part) || 0);
    const over = state === 'idle';

    return [{ id, opened: over || at > 0, done: over ? total : Math.max(0, at - 1), total, state, code: over ? null : (code ?? null) }];
}

function watchedPage({ id, state, loading, done, total, code }: BrowserRunPage): Progress {
    return { id, opened: loading !== true && state !== 'starting', done, total, state, code: code ?? null };
}

function atSteps({ state }: Pick<Progress, 'state'>): boolean {
    return state === 'starting' || state === 'working';
}

function readBatches(calls: readonly Call[]): Batch[] {
    const typed = typedBy(calls);
    const batches: Batch[] = [];

    for (const call of calls) {
        const lines = (call.output ?? '').split('\n').map((line) => line.split('\t'));
        const refusal = REFUSAL.exec(call.output ?? '')?.[1] ?? null;
        // A refusal may list the sessions there are, and none of them is the one of this call.
        const answer = refusal === null ? lines.find(([word]) => word === 'session') : undefined;
        const session = answer?.[1] ?? textOf(call.input.session);
        const raw = Array.isArray(call.input.steps) ? call.input.steps : [];
        const url = textOf(call.input.url);
        const pages = lines.filter(([word]) => word === 'page').flatMap(answeredPage);
        const before = batches.findLast((batch) => batch.session !== null && batch.session === session && batch.refused === null);

        if (raw.length === 0 && url === null && before !== undefined) {
            const own = batches.filter((batch) => batch.session === session && batch.refused === null);
            const ending = ENDED_UNDER[refusal ?? ''];

            // The answer is about every page of the session, and each of them is at the last call that ran on it.
            for (const page of pages) {
                const batch = own.findLast(({ pages: held }) => held.some(({ id }) => id === page.id));

                if (batch !== undefined) {
                    batch.pages = batch.pages.map((held) => (held.id === page.id ? page : held));
                } else if (before.named === null) {
                    before.pages = [...before.pages, page];
                }
            }

            if (ending !== undefined) {
                for (const batch of own) {
                    batch.pages = batch.pages.map((page) => (atSteps(page) ? { ...page, state: 'failed', code: ending } : page));
                }
            }

            before.running = call.state === 'running';
            before.ended = shortAddress(answer?.[2] ?? '') ?? before.ended;
            continue;
        }

        const named = Array.isArray(call.input.browsers) ? call.input.browsers.filter((id): id is string => typeof id === 'string') : [];
        const known = named.length > 0 ? named : (before?.pages.map((page) => page.id) ?? ['chrome']);
        const refused = pages.length > 0 ? null : (refusal ?? (call.state === 'error' ? 'other' : null));

        batches.push({
            id: call.id,
            session,
            opens: url === null ? null : shortAddress(url),
            ended: shortAddress(answer?.[2] ?? ''),
            steps: raw.map((step) => stepOf(step, typed)),
            named: named.length === 0 ? null : named,
            pages:
                pages.length > 0
                    ? pages
                    : refused !== null
                      ? []
                      : known.map((id) => ({ id, opened: url === null, done: 0, total: raw.length, state: 'starting', code: null })),
            running: call.state === 'running',
            refused
        });
    }

    return batches;
}

function runs(page: Pick<Progress, 'state'>): boolean {
    return page.state !== 'missing' && page.state !== 'unsupported';
}

function brokeAt(page: Progress): boolean {
    return page.state === 'failed' && !ENDED.has(page.code ?? '');
}

/* What happened with one step over all pages: a line when some page did it, and one per page that could not. */
function linesOf(step: Step, pages: readonly Progress[], did: (page: Progress) => boolean, stands: (page: Progress) => boolean): RunLine[] {
    const failed = pages.filter((page) => stands(page) && brokeAt(page));
    const all = failed.length === pages.length;
    const done: RunLine[] = pages.some(did) ? [{ ...step, state: 'done', code: null, page: null }] : [];

    return [
        ...done,
        ...(all ? failed.slice(0, 1) : failed).map((page): RunLine => ({ ...step, state: 'failed', code: page.code, page: all ? null : page.id }))
    ];
}

function batchLines({ opens, steps, pages, refused }: Batch): RunLine[] {
    if (refused !== null) {
        return HELD.has(refused) ? [] : [{ verb: 'run', object: null, state: 'failed', code: refused, page: null }];
    }

    const own = pages.filter(runs);

    if (own.length === 0) {
        return [];
    }

    const did = (page: Progress, i: number): boolean => page.opened && page.done > i;
    // A page that failed before the close step keeps the browser open, unless it was the browser that went.
    const closed = own.every((page) => did(page, steps.length - 1));
    const kept = steps.at(-1)?.verb === 'close' && !own.some(atSteps) && own.some((page) => brokeAt(page) && page.code !== 'crashed');

    return [
        ...(opens === null
            ? []
            : linesOf(
                  { verb: 'open', object: opens },
                  own,
                  (page) => page.opened,
                  (page) => !page.opened
              )),
        ...steps.flatMap((step, i) =>
            linesOf(
                step,
                own,
                (page) => did(page, i) && (step.verb !== 'close' || closed),
                (page) => page.opened && page.done === i
            )
        ),
        ...(kept ? [{ verb: 'kept', object: null, state: 'done', code: null, page: null } as const] : [])
    ];
}

/* What the page that is furthest behind does, since that is what the call waits for. */
function currentLine({ opens, steps, pages }: Batch): RunLine | null {
    const busy = pages.filter((page) => runs(page) && page.state !== 'failed' && (!page.opened || page.done < steps.length));
    const last = busy.toSorted((a, b) => Number(a.opened) - Number(b.opened) || a.done - b.done)[0];
    const step = last === undefined ? undefined : last.opened ? steps[last.done] : { verb: 'open' as const, object: opens };

    return step === undefined ? null : { ...step, state: 'running', code: null, page: null };
}

/* Every page of the session these calls ended in, as the last call that ran on it left it. */
function lastPages(batches: readonly Batch[]): Array<Progress & { sessionId: string | null }> {
    const sessionId = batches.findLast((batch) => batch.pages.length > 0)?.session ?? null;
    const pages = new Map(batches.filter((batch) => batch.session === sessionId).flatMap((batch) => batch.pages.map((page) => [page.id, page])));

    return [...pages.values()].map((page) => ({ ...page, sessionId }));
}

/* A session belongs to these calls when one of them named it, or when a call that has not answered yet opened it. */
function openSessions(batches: readonly Batch[], calls: readonly Call[], sessions: readonly BrowserRunSession[]): BrowserRunSession[] {
    const named = new Set(batches.map((batch) => batch.session));
    const starting = calls.find((call) => call.state === 'running' && textOf(call.input.session) === null);

    return sessions.filter((session) => named.has(session.sessionId) || (starting !== undefined && session.startedAt >= starting.createdAt));
}

/*
 * What the card shows of a run of `browser_run` calls: what the calls say, and for a session that is open what the
 * machine says of it. A card the chat went on from gets no sessions, since they are at the calls of a later one.
 */
export function readBrowserRun(steps: readonly ToolRunStep[], sessions: readonly BrowserRunSession[]): BrowserRunView {
    const calls = steps.filter((step) => step.kind === 'call');
    const batches = readBatches(calls);
    const open = openSessions(batches, calls, sessions);

    for (const session of open) {
        const accepted = batches.filter((candidate) => candidate.refused === null);
        const batch = accepted.findLast((candidate) => candidate.session === session.sessionId) ?? accepted.findLast((candidate) => candidate.session === null);

        if (batch === undefined) {
            continue;
        }

        batch.session = session.sessionId;

        const own = session.pages.filter((page) => batch.named?.includes(page.id) ?? true);
        const running = own.filter(runs);

        // The machine tells of a new call a moment after the chat does; until then it still counts the steps of the one before.
        if (running.length > 0 && running.every((page) => page.total === batch.steps.length)) {
            batch.pages = own.map(watchedPage);
            batch.running ||= session.busy;
        }
    }

    const last = batches.at(-1);
    // A call written wrong did nothing, and the agent writes it again: only when it ends there is there something to say.
    const corrected = (batch: Batch): boolean => batch !== last && batch.refused?.startsWith('bad-') === true;
    const lines = new Map(batches.map((batch) => [batch.id, corrected(batch) ? [] : batchLines(batch)]));
    const at = batches.findLast((batch) => batch.running);
    const sessionOf = open.at(-1);
    const address = sessionOf?.address ?? batches.map((batch) => batch.ended ?? batch.opens).findLast((there) => there !== null) ?? null;

    const pages: RunPage[] =
        open.length > 0
            ? open.flatMap((session) =>
                  session.pages.map(({ id, state, done, total, code, loading = false }) => ({
                      id,
                      sessionId: session.sessionId,
                      state,
                      done,
                      total,
                      live: runs({ state }) && code !== 'crashed',
                      loading
                  }))
              )
            : lastPages(batches).map(({ id, state, done, total, code, sessionId }) => ({
                  id,
                  sessionId,
                  state: state === 'failed' && ENDED.has(code ?? '') ? 'idle' : state,
                  done,
                  total,
                  live: false,
                  loading: false
              }));

    return {
        address,
        pages,
        lines,
        now: at === undefined ? null : currentLine(at),
        failed: [...lines.values()].flat().filter((line) => line.state === 'failed').length,
        open,
        stopped: open.length === 0 && (STOPPED.has(last?.refused ?? '') || last?.pages.some((page) => STOPPED.has(page.code ?? '')) === true)
    };
}
