import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ManualClock } from '@adecore/agents/testing';
import type { BrowserStep } from '@ruimte/actions';
import type { RuntimeMode } from '@ruimte/contracts';
import { NodeLifecycle } from '../node-lifecycle.ts';
import { cardFakes } from '../testing/card-fakes.ts';
import { settle, turnOver } from '../testing/settle.ts';
import { CARD_MS } from './approvals.ts';
import { BrowserRuns, SESSION_IDLE_MS, type BrowserRunAnswer, type BrowserRunInput } from './browser-runs.ts';
import { FakeBrowsers } from './fake-browser-test-helpers.ts';

const LOCAL = 'http://localhost:3000/login?token=abc';
const PUBLIC = 'https://example.com/pricing';
const CLICK: BrowserStep = { do: 'click', role: 'button', name: 'Sign in' };

let home: string;
let clock: ManualClock;
let browsers: FakeBrowsers;
let cards: ReturnType<typeof cardFakes>;
let mode: RuntimeMode;
let enabled: boolean;
let runs: BrowserRuns;
let published: number;

beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'ruimte-browser-runs-'));
    clock = new ManualClock();
    browsers = new FakeBrowsers();
    cards = cardFakes();
    mode = 'supervised';
    enabled = true;
    published = 0;
    runs = new BrowserRuns({
        home,
        seam: browsers.seam,
        clock,
        enabled: () => enabled,
        deniedPorts: () => [4210],
        modeOf: () => mode,
        describe: async () => ({ nodeTitle: 'Sign-in check', projectId: 'p1', projectName: 'Shop' }),
        chats: cards.ports.chats
    });
    runs.subscribe('desk', () => {
        published += 1;
    });
});

afterEach(async () => {
    await runs.endAll('gone');
    await rm(home, { recursive: true, force: true });
});

/* Lets time go by until the promise is settled. */
async function passing<T>(work: Promise<T>): Promise<T> {
    let settled = false;
    const done = (): void => {
        settled = true;
    };
    work.then(done, done);
    while (!settled) {
        await turnOver();
        await settle();
        if (!settled) {
            clock.advance(100);
        }
    }
    return work;
}

/* Lets time go by until something happened, for a call that is still out. */
async function until(happened: () => boolean): Promise<void> {
    for (let i = 0; i < 2000 && !happened(); i++) {
        await turnOver();
        await settle();
        if (!happened()) {
            clock.advance(100);
        }
    }
    expect(happened()).toBe(true);
}

function call(input: Partial<BrowserRunInput>, caller = 'chat-1'): Promise<BrowserRunAnswer> {
    return runs.run(caller, { url: null, session: null, browsers: null, steps: [], ...input });
}

function run(input: Partial<BrowserRunInput>, caller = 'chat-1'): Promise<BrowserRunAnswer> {
    return passing(call(input, caller));
}

async function refusalOf(work: Promise<unknown>): Promise<string> {
    return work.then(
        () => 'went on',
        (error: { code?: string }) => error.code ?? String(error)
    );
}

describe('a run', () => {
    test('opens every page at its size in one browser and runs the steps on each', async () => {
        const answer = await run({ url: LOCAL, browsers: ['chrome', 'chrome@390x844'], steps: [{ do: 'fill', label: 'Email', value: 'a@b.co' }, CLICK] });

        expect(browsers.launched).toHaveLength(1);
        expect(browsers.pages.map((page) => page.size)).toEqual([
            { width: 1280, height: 800 },
            { width: 390, height: 844 }
        ]);
        expect(answer.pages.map(({ id, state, at, total }) => ({ id, state, at, total }))).toEqual([
            { id: 'chrome', state: 'done', at: 2, total: 2 },
            { id: 'chrome@390x844', state: 'done', at: 2, total: 2 }
        ]);
        for (const page of browsers.pages) {
            expect(page.navigated).toEqual([LOCAL]);
            expect(page.inputs).toContainEqual({ kind: 'text', text: 'a@b.co' });
            expect(page.inputs.at(-1)).toEqual({ kind: 'click', x: 10, y: 20, button: 'left', count: 1 });
        }
    });

    test('shows a person the host and path without the query, and the steps as they get done', async () => {
        const { session } = await run({ url: LOCAL, steps: [CLICK] });

        expect(runs.status().sessions).toMatchObject([
            {
                sessionId: session,
                nodeId: 'chat-1',
                address: 'localhost:3000/login',
                paused: false,
                busy: false,
                pages: [{ id: 'chrome', state: 'idle', done: 1, total: 1 }]
            }
        ]);
        expect(published).toBeGreaterThan(3);
    });

    test('follows the address when a page goes elsewhere by itself in the middle of a step', async () => {
        const waiting = call({ url: LOCAL, steps: [CLICK, { do: 'wait', seconds: 20 }] });
        await until(() => runs.status().sessions[0]?.pages[0]?.done === 1);
        browsers.pages[0]!.events.moved('http://localhost:3000/carts?id=1');
        expect(runs.status().sessions[0]).toMatchObject({ address: 'localhost:3000/carts', busy: true });
        await passing(waiting);
    });

    test('goes on in the page of an earlier call, with only the pages it names', async () => {
        const { session } = await run({ url: LOCAL, browsers: ['chrome', 'chrome@390x844'] });
        const answer = await run({ session, browsers: ['chrome@390x844'], steps: [CLICK] });

        expect(answer.pages.map((page) => page.id)).toEqual(['chrome@390x844']);
        expect(browsers.pages[0]!.inputs).toEqual([]);
        expect(browsers.pages[1]!.navigated).toEqual([LOCAL]);
        expect(browsers.launched).toHaveLength(1);
    });

    test('one page that fails says why with a picture, and the others go on', async () => {
        browsers.answer = (question, page) =>
            question.op === 'find' && page.size.width === 390 ? { state: 'covered', what: 'button "Sign in"', by: 'div "Cookies"' } : undefined;
        const answer = await run({ url: LOCAL, browsers: ['chrome', 'chrome@390x844'], steps: [CLICK, { do: 'look' }] });

        expect(answer.pages).toEqual([
            { id: 'chrome', state: 'done', at: 2, total: 2, code: null, note: 'Welcome' },
            { id: 'chrome@390x844', state: 'failed', at: 1, total: 2, code: 'covered', note: 'button "Sign in" is covered by div "Cookies"' }
        ]);
        expect(answer.shots).toEqual([{ page: 'chrome@390x844', path: expect.stringContaining(home), asked: false }]);
        expect(runs.status().sessions[0]!.pages[1]).toMatchObject({ state: 'failed', done: 0, code: 'covered' });
    });

    test('every browser gets one process of its own, and one that is not here leaves the others going', async () => {
        const answer = await run({ url: LOCAL, browsers: ['webkit', 'chrome', 'firefox', 'firefox@390x844'], steps: [CLICK] });

        expect(answer.pages.map((page) => page.state)).toEqual(['missing', 'done', 'done', 'done']);
        expect(answer.ended).toBe(false);
        expect(browsers.launched.map(({ engine, pages }) => [engine, pages.length])).toEqual([
            ['chrome', 1],
            ['firefox', 2]
        ]);
        expect(new Set(browsers.launched.map(({ options }) => options.profile)).size).toBe(2);
        await run({ session: answer.session, steps: [{ do: 'close' }] });
        expect(browsers.launched.every(({ closed }) => closed)).toBe(true);
    });

    test('a machine without a Chrome says so and keeps no session', async () => {
        browsers.installed.clear();
        const answer = await run({ url: LOCAL });

        expect(answer).toMatchObject({ ended: true, pages: [{ state: 'missing' }] });
        expect(runs.status().sessions).toEqual([]);
    });

    test('what the pages agree on is told once', async () => {
        browsers.answer = (question, page) =>
            question.op === 'look' ? ['heading "Shop"', 'link "Home"', page.size.width === 390 ? 'button "Menu"' : 'link "Cart"', 'link "Help"'] : undefined;
        const answer = await run({ url: LOCAL, browsers: ['chrome', 'chrome@1024x768', 'chrome@390x844'], steps: [{ do: 'look' }] });

        expect(answer.looks).toEqual([
            { step: 1, pages: ['chrome', 'chrome@1024x768'], differsFrom: null, lines: ['heading "Shop"', 'link "Home"', 'link "Cart"', 'link "Help"'] },
            { step: 1, pages: ['chrome@390x844'], differsFrom: 'chrome', lines: ['- link "Cart"', '+ button "Menu"'] }
        ]);
    });

    test('says what the console and the scripts of a page wrote', async () => {
        browsers.script = (script) => {
            browsers.pages[0]!.events.console('error', 'boom');
            browsers.pages[0]!.events.dialog('confirm', 'Sure?');
            return { script };
        };
        const answer = await run({ url: LOCAL, steps: [{ do: 'eval', script: '1' }] });

        expect(answer.results).toEqual([
            { page: 'chrome', step: 1, kind: 'error', text: 'boom' },
            { page: 'chrome', step: 1, kind: 'dialog', text: 'confirm "Sure?" was dismissed' },
            { page: 'chrome', step: 1, kind: 'eval', text: '{"script":"1"}' }
        ]);
    });
});

describe('time', () => {
    test('a call answers after 45 seconds while the page goes on, and the next one hears the end', async () => {
        let there = false;
        browsers.answer = (question) => (question.op === 'any' ? there : undefined);
        const before = clock.now();
        const wait: BrowserStep = { do: 'wait', text: 'Ready', seconds: 40 };
        const first = await run({ url: LOCAL, steps: [{ do: 'wait', seconds: 30 }, wait] });

        expect(clock.now() - before).toBeWithin(45_000, 46_000);
        expect(first.pages[0]).toMatchObject({ state: 'waiting', at: 2, total: 2, code: 'working' });
        expect(await refusalOf(run({ session: first.session, steps: [CLICK] }))).toBe('busy');

        there = true;
        const second = await run({ session: first.session });
        expect(second.pages[0]).toMatchObject({ state: 'done', at: 2 });
    });

    test('a picture still on its way to the disk when a call answers comes with the next one', async () => {
        const disk = Promise.withResolvers<void>();
        browsers.disk = disk.promise;
        const { session, shots } = await run({ url: LOCAL, steps: [{ do: 'shot' }] });
        expect(shots).toEqual([]);

        disk.resolve();
        expect((await run({ session })).shots).toMatchObject([{ page: 'chrome', asked: true }]);
    });

    test('a session ends ten minutes after its last call, and its agent hears so', async () => {
        const { session } = await run({ url: LOCAL });
        clock.advance(SESSION_IDLE_MS - 1000);
        await run({ session });
        clock.advance(SESSION_IDLE_MS - 1000);
        expect(browsers.launched[0]!.closed).toBe(false);
        clock.advance(2000);
        await settle();

        expect(browsers.launched[0]!.closed).toBe(true);
        expect(await refusalOf(call({ session }))).toBe('idle');
    });

    test('a pause holds the next step until the person resumes', async () => {
        const { session } = await run({ url: LOCAL });
        await runs.control(session, 'pause');
        const paused = await run({ session, steps: [CLICK] });

        expect(paused.pages[0]).toMatchObject({ state: 'waiting', code: 'paused' });
        expect(browsers.pages[0]!.inputs).toEqual([]);
        expect(runs.status().sessions[0]).toMatchObject({ paused: true, busy: true });

        await runs.control(session, 'resume');
        expect((await run({ session })).pages[0]).toMatchObject({ state: 'done', at: 1 });
    });

    test('a stop answers the call that is out at once and tells the next one', async () => {
        const out = call({ url: LOCAL, steps: [{ do: 'wait', seconds: 40 }] });
        await until(() => runs.status().sessions[0]?.pages[0]?.state === 'working');
        const { sessionId } = runs.status().sessions[0]!;
        await runs.control(sessionId, 'stop');
        const answer = await out;

        expect(answer).toMatchObject({ ended: true, pages: [{ state: 'failed', code: 'stopped' }] });
        expect(browsers.launched[0]!.closed).toBe(true);
        expect(runs.status().sessions).toEqual([]);
        expect(await refusalOf(call({ session: sessionId, steps: [CLICK] }))).toBe('stopped');
        expect(await refusalOf(runs.control(sessionId, 'pause'))).toBe('unknown-session');
    });
});

describe('a close step', () => {
    const CLOSE: BrowserStep = { do: 'close' };
    const BOTH = ['chrome', 'chrome@390x844'];

    test('ends the session after the call that brought it had to answer, and a next call still hears how it went', async () => {
        let there = false;
        browsers.answer = (question) => (question.op === 'any' ? there : undefined);
        const steps: BrowserStep[] = [{ do: 'wait', seconds: 30 }, { do: 'wait', text: 'Ready', seconds: 40 }, { do: 'shot' }, CLOSE];
        const first = await run({ url: LOCAL, browsers: BOTH, steps });
        expect(first).toMatchObject({ ended: false, pages: [{ state: 'waiting' }, { state: 'waiting' }] });

        there = true;
        await until(() => browsers.launched[0]!.closed);
        expect(runs.status().sessions).toEqual([]);

        const after = await run({ session: first.session });
        expect(after).toMatchObject({
            ended: true,
            pages: [
                { state: 'done', at: 4 },
                { state: 'done', at: 4 }
            ],
            shots: [{ asked: true }, { asked: true }]
        });
        expect(await refusalOf(call({ session: first.session }))).toBe('ended');
    });

    test('waits for the pages of another call', async () => {
        const { session } = await run({ url: LOCAL, browsers: BOTH });
        const other = call({ session, browsers: ['chrome'], steps: [{ do: 'wait', seconds: 20 }, CLICK] });
        await until(() => runs.status().sessions[0]?.busy === true);
        expect(await run({ session, browsers: ['chrome@390x844'], steps: [CLOSE] })).toMatchObject({ ended: false, pages: [{ state: 'done' }] });

        expect(await passing(other)).toMatchObject({ ended: true, pages: [{ id: 'chrome', state: 'done', at: 2 }] });
        expect(browsers.launched[0]!.closed).toBe(true);
    });

    test('that a page never came to leaves the session open to look at', async () => {
        browsers.answer = (question, page) => (question.op === 'find' && page.size.width === 390 ? { state: 'none' } : undefined);
        const { session, ended, pages } = await run({ url: LOCAL, browsers: BOTH, steps: [CLICK, CLOSE] });
        expect(ended).toBe(false);
        expect(pages.map((page) => page.state)).toEqual(['done', 'failed']);
        expect(await run({ session, steps: [{ do: 'look' }] })).toMatchObject({ ended: false, pages: [{ state: 'done' }, { state: 'done' }] });
        expect((await run({ session, steps: [CLOSE] })).ended).toBe(true);
    });

    test('that a page never came to is off for good, whatever a later call does on that page', async () => {
        browsers.answer = (question, page) => (question.op === 'find' && page.size.width === 1280 ? { state: 'none' } : undefined);
        const steps: BrowserStep[] = [{ do: 'wait', seconds: 30 }, CLICK, { do: 'wait', seconds: 40 }, CLOSE];
        const { session, pages } = await run({ url: LOCAL, browsers: BOTH, steps });
        expect(pages.map((page) => page.state)).toEqual(['failed', 'waiting']);

        await run({ session, browsers: ['chrome'], steps: [{ do: 'look' }] });
        expect(await run({ session })).toMatchObject({ ended: false, pages: [{ state: 'done' }, { state: 'done', at: 4 }] });
        expect(browsers.launched[0]!.closed).toBe(false);
    });

    test('that a page came to still counts after a later call failed on that page', async () => {
        browsers.answer = (question, page) => (question.op === 'find' && page.size.width === 1280 ? { state: 'none' } : undefined);
        const { session } = await run({ url: LOCAL, browsers: BOTH });
        const slow = call({ session, browsers: ['chrome@390x844'], steps: [{ do: 'wait', seconds: 30 }] });
        await until(() => runs.status().sessions[0]?.busy === true);
        await run({ session, browsers: ['chrome'], steps: [CLOSE] });
        expect(await run({ session, browsers: ['chrome'], steps: [CLICK] })).toMatchObject({ ended: false, pages: [{ code: 'not-found' }] });

        expect(await passing(slow)).toMatchObject({ ended: true });
    });
});

describe('public addresses', () => {
    test('a lookup that ends after the session did asks nobody', async () => {
        const lookup = Promise.withResolvers<void>();
        browsers.lookup = lookup.promise;
        const out = call({ url: PUBLIC });
        await until(() => browsers.pages[0]?.navigated.length === 1);
        await runs.control(runs.status().sessions[0]!.sessionId, 'stop');
        lookup.resolve();
        await out;
        await settle();

        expect(runs.status().approvals).toEqual([]);
        expect(cards.heldKeys('chat-1')).toEqual([]);
    });

    test('wait for one yes, which holds for the session', async () => {
        const out = call({ url: PUBLIC, browsers: ['chrome', 'chrome@390x844'] });
        await until(() => runs.status().approvals.length === 1);
        const [approval] = runs.status().approvals;

        expect(approval).toMatchObject({ nodeId: 'chat-1', nodeTitle: 'Sign-in check', projectName: 'Shop', host: 'example.com' });
        expect(browsers.pages.map((page) => page.url)).toEqual(['about:blank', 'about:blank']);
        expect(cards.heldKeys('chat-1')).toHaveLength(1);

        expect(runs.answerApproval(approval!.requestId, true)).toBe(true);
        expect(runs.answerApproval(approval!.requestId, true)).toBe(false);
        const answer = await passing(out);

        expect(answer.pages.map((page) => page.state)).toEqual(['done', 'done']);
        expect(cards.heldKeys('chat-1')).toEqual([]);
        await run({
            session: answer.session,
            steps: [
                { do: 'go', url: 'http://dev.internal/' },
                { do: 'go', url: PUBLIC }
            ]
        });
        expect(runs.status().approvals).toEqual([]);
    });

    test('a redirect from a local page is held, and a no stops it', async () => {
        browsers.redirects = { 'http://localhost:3000/out': PUBLIC };
        const out = call({ url: 'http://localhost:3000/out' });
        await until(() => runs.status().approvals.length === 1);
        expect(browsers.pages[0]!.url).toBe('http://localhost:3000/out');

        runs.answerApproval(runs.status().approvals[0]!.requestId, false);
        const answer = await passing(out);
        expect(answer.pages[0]).toMatchObject({ state: 'failed', code: 'declined' });
        expect(browsers.pages[0]!.url).toBe('http://localhost:3000/out');

        const again = await run({ session: answer.session, steps: [{ do: 'go', url: PUBLIC }] });
        expect(again.pages[0]).toMatchObject({ code: 'declined' });
        expect(runs.status().approvals).toEqual([]);
    });

    test('the call says it waits, and the step it holds loses no time', async () => {
        const answer = await run({ url: PUBLIC });
        expect(answer.pages[0]).toMatchObject({ state: 'waiting', code: 'awaiting-approval' });

        runs.answerApproval(runs.status().approvals[0]!.requestId, true);
        expect((await run({ session: answer.session })).pages[0]).toMatchObject({ state: 'done' });
    });

    test('a card nobody answers goes, and the page hears that', async () => {
        const { session } = await run({ url: PUBLIC });
        clock.advance(CARD_MS - 60_000);
        const answer = await run({ session });
        expect(answer.pages[0]).toMatchObject({ code: 'awaiting-approval' });
        expect(runs.status().approvals).toHaveLength(1);

        await runs.control(session, 'stop');
        expect(runs.status().approvals).toEqual([]);
        expect(cards.heldKeys('chat-1')).toEqual([]);
    });

    test('nobody is asked in Full access, and a change to it lets a waiting page go on', async () => {
        const { session } = await run({ url: PUBLIC });
        mode = 'full-access';
        expect((await run({ session })).pages[0]).toMatchObject({ state: 'done' });
        expect(runs.status().approvals).toEqual([]);

        await run({ url: PUBLIC }, 'chat-2');
        expect(runs.status().approvals).toEqual([]);
    });

    test('a port of Ruimte stays shut in Full access', async () => {
        mode = 'full-access';
        expect((await run({ url: 'http://localhost:4210/' })).pages[0]).toMatchObject({ state: 'failed', code: 'ruimte-port' });
    });
});

describe('limits', () => {
    test('two sessions per agent, and none of another', async () => {
        const { session } = await run({ url: LOCAL });
        await run({ url: LOCAL });

        expect(await refusalOf(call({ url: LOCAL }))).toBe('too-many-sessions');
        expect(await refusalOf(call({ session }, 'chat-2'))).toBe('unknown-session');
        expect((await run({ session, steps: [{ do: 'close' }] })).ended).toBe(true);
        expect((await run({ url: LOCAL })).ended).toBe(false);
        expect(await refusalOf(call({ session }))).toBe('ended');
    });

    test('six pages a session and twelve a machine', async () => {
        const sizes = (count: number): string[] => Array.from({ length: count }, (_unused, index) => `chrome@${400 + index}x800`);
        expect(await refusalOf(call({ url: LOCAL, browsers: sizes(7) }))).toBe('too-many-pages');
        await run({ url: LOCAL, browsers: sizes(6) });
        await run({ url: LOCAL, browsers: sizes(6) });
        expect(await refusalOf(call({ url: LOCAL }, 'chat-2'))).toBe('too-many-pages');
    });

    test.each([
        ['no url and no session', {}, 'bad-arguments'],
        ['a file address', { url: 'file:///etc/passwd' }, 'bad-url'],
        ['a step to a script address', { url: LOCAL, steps: [{ do: 'go', url: 'javascript:alert(1)' }] }, 'bad-url'],
        ['a browser it does not know', { url: LOCAL, browsers: ['opera'] }, 'bad-arguments'],
        ['a page too small to use', { url: LOCAL, browsers: ['chrome@20x20'] }, 'bad-arguments']
    ] as Array<[string, Partial<BrowserRunInput>, string]>)('refuses %s', async (_name, input, code) => {
        expect(await refusalOf(call(input))).toBe(code);
        expect(browsers.launched).toEqual([]);
    });
});

describe('the end', () => {
    test('a session goes with its chat and leaves the others', async () => {
        const lifecycle = new NodeLifecycle();
        runs.follow(lifecycle);
        await run({ url: LOCAL });
        await run({ url: LOCAL }, 'chat-2');
        await lifecycle.emit('closed', 'chat-1');
        await settle();

        expect(browsers.launched.map((browser) => browser.closed)).toEqual([true, false]);
    });

    test('a stop does not wait for a browser that is still starting', async () => {
        browsers.hangs = true;
        const out = call({ url: LOCAL });
        await until(() => runs.status().sessions.length === 1);
        const { sessionId } = runs.status().sessions[0]!;
        let stopped = false;
        const stop = runs.control(sessionId, 'stop').then(() => {
            stopped = true;
        });
        await turnOver();
        await settle();
        expect(stopped).toBe(true);
        await stop;
        expect((await out).pages[0]).toMatchObject({ state: 'failed', code: 'stopped' });
    });

    test('a page that crashes under a step says so, whatever the step made of it', async () => {
        browsers.answer = (question, page) => {
            if (question.op !== 'find') {
                return undefined;
            }
            page.events.gone('The page crashed');
            throw new Error('Target closed');
        };
        const answer = await run({ url: LOCAL, steps: [CLICK] });
        expect(answer.pages[0]).toMatchObject({ state: 'failed', code: 'crashed', note: 'The page crashed' });
        browsers.answer = () => undefined;
        expect((await run({ session: answer.session, steps: [{ do: 'go', url: LOCAL }, CLICK] })).pages[0]).toMatchObject({ state: 'done', at: 2 });
    });

    test('a browser that crashes ends its session, and the call says so', async () => {
        const out = call({ url: LOCAL, steps: [{ do: 'wait', seconds: 40 }] });
        await until(() => runs.status().sessions[0]?.pages[0]?.state === 'working');
        browsers.launched[0]!.options.crashed();

        expect((await out).pages[0]).toMatchObject({ state: 'failed', code: 'crashed' });
        expect(runs.status().sessions).toEqual([]);
    });

    test('a browser that crashes beside another takes only its own pages along, and starts again on the next call', async () => {
        const { session } = await run({ url: LOCAL, browsers: ['chrome', 'firefox'] });
        browsers.launched.find(({ engine }) => engine === 'firefox')!.options.crashed();
        expect(runs.status().sessions[0]?.pages.map(({ state, code }) => code ?? state)).toEqual(['idle', 'crashed']);

        const again = await run({ session, url: LOCAL, steps: [CLICK] });
        expect(again.pages.map((page) => page.state)).toEqual(['done', 'done']);
        expect(browsers.launched.map(({ engine }) => engine)).toEqual(['chrome', 'firefox', 'firefox']);
    });

    test('the switch ends every session and refuses the next', async () => {
        await run({ url: LOCAL });
        enabled = false;
        await runs.endAll('off');

        expect(browsers.launched[0]!.closed).toBe(true);
        expect(await refusalOf(call({ url: LOCAL }))).toBe('browsers-off');
    });

    test('what a killed daemon left goes before the first browser starts', async () => {
        await run({ url: LOCAL });
        await run({ url: LOCAL });
        expect(browsers.cleared).toEqual([join(home, 'browser-runs')]);
        expect(browsers.launched[0]!.options.profile.startsWith(join(home, 'browser-runs'))).toBe(true);
    });
});

describe('the live picture', () => {
    const frames: number[] = [];

    beforeEach(() => {
        frames.length = 0;
        runs.films.subscribe('desk', () => {
            frames.push(1);
        });
    });

    test('a page is filmed only while somebody watches, once for all who do', async () => {
        const { session } = await run({ url: LOCAL, steps: [CLICK] });
        const [page] = browsers.pages;
        expect(page!.films).toBe(0);

        await runs.watch('desk', { watchId: 'w1', sessionId: session, page: 'chrome', width: 640 });
        await runs.watch('phone', { watchId: 'w1', sessionId: session, page: 'chrome', width: 640 });
        await settle();
        expect(page!.films).toBe(1);
        expect(page!.filming.size).toBe(1);

        runs.films.unwatch('desk', 'w1');
        await settle();
        expect(page!.filming.size).toBe(1);
        runs.films.detachAll('phone');
        await settle();
        expect(page!.filming.size).toBe(0);
        expect(page!.captures).toEqual([]);
    });

    test('a page that is watched stays for its last picture after a close step, and the answer still says it ended', async () => {
        const { session } = await run({ url: LOCAL });
        await runs.watch('desk', { watchId: 'w1', sessionId: session, page: 'chrome', width: 640 });
        await settle();
        const closing = call({ session, steps: [CLICK, { do: 'close' }] });
        await until(() => runs.status().sessions[0]?.pages[0]?.done === 2 && !runs.status().sessions[0]!.busy);
        expect(browsers.pages[0]!.filming.size).toBe(1);

        expect(await passing(closing)).toMatchObject({ ended: true });
        await settle();
        expect(browsers.pages[0]!.filming.size).toBe(0);
        expect(browsers.launched[0]!.closed).toBe(true);
    });

    test('a stop ends the film, and a page that is over has none', async () => {
        const { session } = await run({ url: LOCAL });
        await runs.watch('desk', { watchId: 'w1', sessionId: session, page: 'chrome', width: 640 });
        await settle();
        await runs.control(session, 'stop');
        await settle();

        expect(browsers.pages[0]!.filming.size).toBe(0);
        expect(await refusalOf(runs.watch('desk', { watchId: 'w2', sessionId: session, page: 'chrome', width: 640 }))).toBe('page-not-live');
    });
});
