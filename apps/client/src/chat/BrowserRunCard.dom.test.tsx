import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { BrowserRunPage, BrowserRunSession, ChatInfo, ChatItem, ProjectCanvasView, RequestType } from '@ruimte/contracts';
import { act } from 'react';
import { browserRunDialog } from '@/browser-runs/picture-dialog';
import { adoptBrowserRuns } from '@/browser-runs/watch';
import { currentEndpointId } from '@/state/current-endpoint';
import { adoptEndpointInfo } from '@/workspace/server-info';
import { chatInfoOf } from '../../testing/chat-info';
import { openChatPage } from '../../testing/chat-page';
import { clickOn, layOutChat, until, type Mounted } from '../../testing/dom';
import { buttonNamed, buttonWithText } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { claudeProvider } from '../../testing/fake-provider';
import { machineInfo } from '../../testing/machine-row';
import { chatView } from '../../testing/project-fixtures';

const CANVAS: ProjectCanvasView = { kind: 'canvas', id: 'main', name: 'Board', nodes: [], texts: [], edges: [], layouts: [] };
const URL = 'http://localhost:3000/login?token=abc';
const SIGN_IN = [
    { do: 'fill', label: 'Email', value: 'ada@example.com' },
    { do: 'fill', label: 'Password', value: 'open-sesame' },
    { do: 'click', role: 'button', name: 'Sign in' },
    { do: 'wait', text: 'Welcome' }
];
const BOTH = ['chrome', 'chrome@390x844'];

let views = 0;
let chatId = '';
let machine: FakeMachine;
let page: Mounted;
let close: () => Promise<void>;
let restores: (() => void)[] = [];
let calls = 0;
let film: ((head: { watchId: string; sequence: number; width: number; height: number }, data: Uint8Array) => void) | null = null;

function call(input: Record<string, unknown>, output: string | null, state: 'running' | 'done' | 'error' = 'done', tool = 'browser_run'): ChatItem {
    calls += 1;
    return {
        id: `call-${calls}`,
        kind: 'tool',
        createdAt: calls,
        turnId: null,
        toolUseId: `call-${calls}`,
        name: `mcp__ruimte__${tool}`,
        input,
        output,
        state,
        parentToolUseId: null
    } as ChatItem;
}

async function openChat(items: ChatItem[], options: { features?: RequestType[]; info?: Partial<ChatInfo> } = {}): Promise<void> {
    views += 1;
    chatId = `chat-run${views}`;
    machine = new FakeMachine();
    Object.assign(machine, {
        onLiveFrame: (_event: string, handler: typeof film) => {
            film = handler;
            return () => undefined;
        }
    });
    machine.answer('provider.list', () => ({ providers: [claudeProvider({ chat: true, terminal: true, hooks: true })] }));
    machine.answer('chat.attach', (payload) => ({ info: chatInfoOf(payload.chatId, options.info), items, seq: 1 }) as never);
    if (options.features) {
        machine.answersOnly(options.features);
    }
    ({ page, close } = await openChatPage(machine, [chatView(chatId), CANVAS]));
}

function pageAt(id: string, done: number, patch: Partial<BrowserRunPage> = {}): BrowserRunPage {
    const [width, height] = id.includes('@') ? [390, 844] : [1280, 800];
    return { id, browser: 'chrome', width, height, state: 'working', done, total: 4, ...patch };
}

async function machineSays(pages: BrowserRunPage[], patch: Partial<BrowserRunSession> = {}, asks = false): Promise<void> {
    const session: BrowserRunSession = {
        sessionId: 's1',
        nodeId: chatId,
        address: 'localhost:3000/login',
        paused: false,
        busy: true,
        startedAt: 1e6,
        pages,
        ...patch
    };
    const approval = {
        requestId: 'r1',
        sessionId: 's1',
        nodeId: chatId,
        nodeTitle: 'Checks',
        projectId: 'p1',
        projectName: 'Shop',
        host: 'example.com',
        createdAt: 1,
        expiresAt: 2
    };
    await act(async () => adoptBrowserRuns(currentEndpointId(), { sessions: [session], approvals: asks ? [approval] : [] }));
}

function text(): string {
    return page.host.textContent ?? '';
}

function icons(): number {
    return page.host.querySelectorAll('canvas.invisible').length;
}

beforeEach(() => {
    const bitmaps = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    Object.defineProperty(globalThis, 'createImageBitmap', { configurable: true, value: async () => ({ width: 1, height: 1, close: () => undefined }) });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 });
    const back = (target: object, name: string, previous: PropertyDescriptor | undefined): void => {
        if (previous) {
            Object.defineProperty(target, name, previous);
        } else {
            Reflect.deleteProperty(target, name);
        }
    };
    restores = [layOutChat(), () => back(globalThis, 'createImageBitmap', bitmaps), () => back(HTMLElement.prototype, 'clientWidth', width)];
    film = null;
});

afterEach(async () => {
    await act(async () => {
        browserRunDialog.set(null);
        adoptBrowserRuns(currentEndpointId(), { sessions: [], approvals: [] });
    });
    await close();
    for (const restore of restores.reverse()) {
        restore();
    }
});

describe('the card of what an agent does in browsers of its own', () => {
    test('shows each page with how far it is, what was done and what it does now, and never what was typed', async () => {
        await openChat([call({ url: URL, browsers: BOTH, steps: SIGN_IN }, null, 'running')]);
        await until(() => text().includes('Opening localhost:3000/login'));
        await machineSays([pageAt('chrome', 3), pageAt('chrome@390x844', 2)]);

        expect(text()).toContain('Clicking "Sign in"');
        expect(text()).toContain('Filled Email');
        expect(text()).toContain('Filled Password');
        expect(text()).toContain('Chrome3/4');
        expect(text()).toContain('Chrome 390×8442/4');
        for (const secret of ['ada@example.com', 'open-sesame', 'token']) {
            expect(text()).not.toContain(secret);
        }
    });

    test('watches every page while it is at work, draws what comes, and stops once the agent is done', async () => {
        await openChat([call({ url: URL, browsers: BOTH, steps: SIGN_IN }, null, 'running')]);
        await machineSays([pageAt('chrome', 1), pageAt('chrome@390x844', 1)]);
        await until(() => machine.requests('browserRun.watch').length === 2);
        const watches = machine.requests('browserRun.watch');
        expect(watches.map(({ sessionId, page: id, width }) => [sessionId, id, width])).toEqual(BOTH.map((id) => ['s1', id, 640]));

        expect(icons()).toBe(2);
        await act(async () => film!({ watchId: watches[1]!.watchId, sequence: 1, width: 390, height: 844 }, new Uint8Array([1])));
        await until(() => icons() === 1);

        await act(async () => adoptBrowserRuns(currentEndpointId(), { sessions: [], approvals: [] }));
        const output = 'session\ts1\thttp://localhost:3000/login\npage\tchrome\tdone\t4/4\tWelcome\npage\tchrome@390x844\tdone\t4/4\tWelcome';
        const finished = { ...call({ url: URL, browsers: BOTH, steps: SIGN_IN }, output), id: `call-${calls - 1}`, toolUseId: `call-${calls - 1}` } as ChatItem;
        await act(async () => machine.emit('chat.event', { chatId, seq: 2, event: { type: 'item', item: finished } as never }));
        await until(() => text().includes('5 steps'));
        await until(() => machine.requests('browserRun.unwatch').length === 2);
        expect(icons()).toBe(1);
        expect(text()).toContain('Waited for "Welcome"');
        expect(text()).not.toContain('Filled Email');
        expect(buttonWithText('Stop', page.host)).toBeNull();
    });

    test('puts one page beside the words', async () => {
        await openChat([call({ url: URL, steps: SIGN_IN }, null, 'running')]);
        await machineSays([pageAt('chrome', 1)]);

        expect(text()).toContain('1/4');
        expect(text()).not.toContain('Chrome1/4');
        expect(buttonNamed('Show Chrome larger', page.host)).not.toBeNull();
    });

    test('opens a page large with the others as tabs, and the small ones stand still meanwhile', async () => {
        await openChat([call({ url: URL, browsers: BOTH, steps: SIGN_IN }, null, 'running')]);
        await machineSays([pageAt('chrome', 1), pageAt('chrome@390x844', 1)]);
        await until(() => machine.requests('browserRun.watch').length === 2);
        await clickOn(buttonNamed('Show Chrome larger', page.host));
        await until(() => machine.requests('browserRun.unwatch').length === 2 && machine.requests('browserRun.watch').length === 3);
        expect(machine.requests('browserRun.watch').at(-1)).toMatchObject({ page: 'chrome', width: 1280 });

        const dialog = document.querySelector('[role="dialog"]')!;
        await clickOn([...dialog.querySelectorAll<HTMLElement>('[role="radio"]')].find((tab) => tab.textContent === 'Chrome 390×844')!);
        await until(() => machine.requests('browserRun.watch').length === 4);
        expect(machine.requests('browserRun.watch').at(-1)).toMatchObject({ page: 'chrome@390x844', width: 1280 });
    });

    test('a new session in the same card starts without the picture of the one before', async () => {
        await openChat([
            call({ url: URL }, 'session\ts0\thttp://localhost:3000/login\npage\tchrome\tdone\t0/0\tWelcome'),
            call({ url: URL, steps: SIGN_IN }, null, 'running')
        ]);
        await machineSays([pageAt('chrome', 1)], { sessionId: 's0' });
        await until(() => machine.requests('browserRun.watch').length === 1);
        const { watchId } = machine.requests('browserRun.watch')[0]!;
        await act(async () => film?.({ watchId, sequence: 1, width: 640, height: 400 }, Uint8Array.of(1)));
        await until(() => icons() === 0);

        await machineSays([pageAt('chrome', 0)]);
        await until(() => icons() === 1);
    });

    test('opens into the other work of the agent before any step was done', async () => {
        const shell = { ...call({ command: 'ls reports' }, 'done'), name: 'Bash' } as ChatItem;
        await openChat([call({ url: URL }, 'refused\tbusy: still runs', 'error'), shell, call({ url: URL, steps: SIGN_IN }, null, 'running')]);
        await machineSays([pageAt('chrome', 0, { loading: true })]);
        expect(text()).not.toContain('ls reports');
        await clickOn([...page.host.querySelectorAll('button')].find((button) => button.textContent?.includes('localhost:3000/login'))!);
        expect(text()).toContain('ls reports');
    });

    test('pauses, goes on and stops every browser it shows', async () => {
        await openChat([call({ url: URL, steps: SIGN_IN }, null, 'running')]);
        await machineSays([pageAt('chrome', 1)]);
        machine.answer('browserRun.control', () => ({ sessions: [], approvals: [] }));
        await clickOn(buttonWithText('Pause', page.host)!);
        await machineSays([pageAt('chrome', 1)], { paused: true });
        expect(text()).toContain('Paused');
        await clickOn(buttonWithText('Resume', page.host)!);
        await machineSays([pageAt('chrome', 1)]);
        await clickOn(buttonWithText('Stop', page.host)!);
        await until(() => machine.requests('browserRun.control').length === 3);
        expect(machine.requests('browserRun.control')).toEqual(['pause', 'resume', 'stop'].map((action) => ({ sessionId: 's1', action })) as never);
    });

    test('marks only the page that failed, and says why', async () => {
        const output =
            'session\ts1\thttp://localhost:3000/login\npage\tchrome\tdone\t4/4\tWelcome\npage\tchrome@390x844\tfailed\t3/4\tcovered\tbutton "Sign in" is covered by div';
        await openChat([call({ url: URL, browsers: BOTH, steps: SIGN_IN }, output)]);
        expect(text()).toContain('1 failed');
        await clickOn([...page.host.querySelectorAll('button')].find((button) => button.textContent?.includes('localhost:3000/login'))!);
        expect(text()).toContain('Clicked "Sign in"');
        expect(text()).toContain('Chrome 390×844: Couldn\'t click "Sign in". Something covers it.');
        const red = [...page.host.querySelectorAll('.text-status-error')].map((element) => element.textContent);
        expect(red).toContain('Chrome 390×8442/4');
        expect(red).not.toContain('Chrome4/4');
    });

    test('reads as done with icons after a reload, without asking for a picture', async () => {
        await openChat([call({ url: URL, steps: SIGN_IN }, 'session\ts1\thttp://localhost:3000/login\npage\tchrome\tdone\t4/4\tWelcome')]);
        expect(text()).toContain('5 steps');
        expect(icons()).toBe(1);
        expect(machine.requests('browserRun.watch')).toEqual([]);
    });

    test('says which browsers are not there, and which a person can install', async () => {
        const answer =
            'refused no-page: No page got anywhere\nsession\ts1\thttp://localhost:3000/\tended\npage\tchrome\tmissing\tThis machine has no Chrome\npage\tfirefox\tmissing\tThis machine has no Firefox\npage\twebkit\tmissing\tNeeds a Mac';
        await openChat([call({ url: URL, browsers: ['chrome', 'firefox', 'webkit'], steps: SIGN_IN }, answer, 'error')]);
        expect(text()).toContain('Chromenot available');
        expect(text()).toContain('WebKitnot available');
        expect(text()).toContain('Install Chrome, Firefox on');
        expect(buttonNamed('Show Chrome larger', page.host)).toBeNull();
    });

    test('shows the steps and one line why where live pages are off, and where the machine is older', async () => {
        await openChat([call({ url: URL, steps: SIGN_IN }, null, 'running')]);
        await act(async () => adoptEndpointInfo(currentEndpointId(), machineInfo({ id: currentEndpointId(), streamingAllowed: false })));
        await machineSays([pageAt('chrome', 1)]);
        expect(text()).toContain('Live pages are turned off on');
        expect(text()).toContain('Filled Email');
        await act(async () => machine.answersOnly(['browserRun.status', 'browserRun.control']));
        await until(() => text().includes('to see the pages here.'));
        expect(machine.requests('browserRun.watch').length).toBeLessThan(2);
    });

    test('waits for the person who is asked about a public address, whose answer goes to the machine', async () => {
        await openChat([call({ url: 'https://example.com/', steps: SIGN_IN }, null, 'running')], { info: { status: 'needs-you' } });
        await machineSays([pageAt('chrome', 0, { loading: true })], { address: 'example.com' }, true);
        expect(text()).toContain('Needs your permission');
        expect(machine.requests('browserRun.watch')).toEqual([]);
        expect(text()).toContain('Let an agent open example.com?');
        expect(text()).toContain('Checks in Shop wants to reach public addresses');
        machine.answer('browserRun.answer', () => ({ accepted: true }));
        await clickOn(buttonWithText('Allow', page.host)!);
        await until(() => machine.requests('browserRun.answer').length === 1);
        expect(machine.requests('browserRun.answer')).toEqual([{ requestId: 'r1', allow: true }]);
    });

    test('a card the agent went on from keeps its own count while a later call works in the same browser', async () => {
        const answer = 'session\ts1\thttp://localhost:3000/login\npage\tchrome\tdone\t4/4\tWelcome\npage\tchrome@390x844\tdone\t4/4\tWelcome';
        const next = { kind: 'user', id: 'next', text: 'Now the carts.', createdAt: 1, turnId: null, attachments: [] } as unknown as ChatItem;
        await openChat([
            call({ url: URL, browsers: BOTH, steps: SIGN_IN }, answer),
            next,
            call({ session: 's1', steps: SIGN_IN.slice(0, 2) }, null, 'running')
        ]);
        await machineSays(BOTH.map((id) => pageAt(id, 1, { total: 2 })));
        expect(text().split('Chrome4/4')).toHaveLength(2);
        expect(text().split('Chrome1/2')).toHaveLength(2);
    });

    test('goes on over a command and a short reply, and opens into them', async () => {
        const said = { id: 'said', kind: 'assistant', createdAt: 0, turnId: null, text: 'Now the carts.', streaming: false } as ChatItem;
        const shell = { ...call({ command: 'ls reports' }, 'exit 1', 'error'), name: 'Bash' } as ChatItem;
        const answer = 'session\ts1\thttp://localhost:3000/login\npage\tchrome\tdone\t1/1\tWelcome';
        await openChat([
            call({ url: URL, steps: [{ do: 'click', text: 'Sign in' }] }, answer),
            shell,
            said,
            call({ session: 's1', steps: [{ do: 'click', text: 'Carts' }] }, answer),
            { ...said, id: 'done', text: 'All checked.' } as ChatItem
        ]);
        expect(text()).toContain('3 steps, 1 other tool call');
        expect(text()).toContain('1 failed');
        expect(text()).toContain('Now the carts.Clicked "Carts"');
        expect(text()).not.toContain('ls reports');

        await clickOn([...page.host.querySelectorAll('button')].find((button) => button.textContent?.includes('localhost:3000/login'))!);
        const places = ['Clicked "Sign in"', 'ls reports', 'Now the carts.', 'Clicked "Carts"'].map((word) => text().indexOf(word));
        expect(places.every((place, i) => place > (places[i - 1] ?? -1))).toBe(true);
    });

    test('stays done while a later turn does something else with the browser still open', async () => {
        const answer = 'session\ts1\thttp://localhost:3000/login\npage\tchrome\tdone\t4/4\tWelcome';
        const turn = (id: string, state: string): ChatItem => ({ id, kind: 'turn', createdAt: 0, state, endedAt: null, costUsd: 0, turnId: id }) as ChatItem;
        const items = [turn('t1', 'completed'), { ...call({ url: URL, steps: SIGN_IN }, answer), turnId: 't1' } as ChatItem, turn('t2', 'running')];
        await openChat(items, { info: { status: 'running', activeTurnId: 't2' } });
        await machineSays([pageAt('chrome', 4, { state: 'idle' })], { busy: false });
        await clickOn([...page.host.querySelectorAll('button')].find((button) => button.textContent?.startsWith('Worked'))!);
        expect(text()).toContain('5 steps');
        expect(text()).not.toContain('Thinking');
        expect(machine.requests('browserRun.watch')).toEqual([]);
    });

    test('asks for a picture again once a page that crashed is replaced', async () => {
        await openChat([call({ url: URL, steps: SIGN_IN }, null, 'running')]);
        await machineSays([pageAt('chrome', 1)]);
        await until(() => machine.requests('browserRun.watch').length === 1);
        await machineSays([pageAt('chrome', 1, { state: 'failed', code: 'crashed' })]);
        await until(() => machine.requests('browserRun.unwatch').length === 1);
        await machineSays([pageAt('chrome', 0)]);
        await until(() => machine.requests('browserRun.watch').length === 2);
    });

    test('gives each kind of tool its own card in one run, with only the last at work', async () => {
        const state = 'app\tMail\tcom.apple.mail\t812\ntree\t[4] Button "New Message" (10,10 20x20)';
        await openChat([call({ app: 'Mail' }, state, 'done', 'computer_state'), call({ url: URL, steps: SIGN_IN }, null, 'running')]);
        await machineSays([pageAt('chrome', 1)]);
        expect(text()).toContain('Mail1 step');
        expect(text()).toContain('localhost:3000/login');
        expect(page.host.querySelectorAll('[role="group"][aria-label="Browser"]')).toHaveLength(1);
    });

    describe('once the agent goes on in an app of the machine', () => {
        const STATE = 'app\tMail\tcom.apple.mail\t812\ntree\t[4] Button "New Message" (10,10 20x20)';
        const ANSWER = 'session\ts1\thttp://localhost:3000/login\npage\tchrome\twaiting\t2/4\tworking\tstill at that step';

        async function goOnInMail(info: Partial<ChatInfo> = {}): Promise<void> {
            const items = [call({ url: URL, steps: SIGN_IN }, ANSWER), call({ app: 'Mail' }, STATE, 'done', 'computer_state')];
            await openChat(items, { info: { status: 'running', activeTurnId: null, ...info } });
        }

        test('a browser that still runs keeps its picture and its buttons', async () => {
            await goOnInMail();
            await machineSays([pageAt('chrome', 1)]);
            await until(() => machine.requests('browserRun.watch').length === 1);
            expect(text()).toContain('Filling Password');
            expect(buttonWithText('Pause', page.host)).not.toBeNull();
            expect(buttonWithText('Stop', page.host)).not.toBeNull();
        });

        test('a paused browser can be resumed', async () => {
            await goOnInMail();
            machine.answer('browserRun.control', () => ({ sessions: [], approvals: [] }));
            await machineSays([pageAt('chrome', 1)], { paused: true, busy: false });
            expect(text()).toContain('Paused');
            await clickOn(buttonWithText('Resume', page.host)!);
            await until(() => machine.requests('browserRun.control').length === 1);
        });

        test('a browser with nothing to do reads as done, and can still be stopped', async () => {
            await goOnInMail();
            await machineSays([pageAt('chrome', 4, { state: 'idle' })], { busy: false });
            expect(text()).toContain('5 steps');
            expect(text()).not.toContain('Thinking');
            expect(machine.requests('browserRun.watch')).toEqual([]);
            expect(buttonWithText('Stop', page.host)).not.toBeNull();
        });
    });
});
