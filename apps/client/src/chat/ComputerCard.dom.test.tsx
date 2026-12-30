import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ChatItem, ComputerFrame, ComputerUseStatus, ProjectCanvasView, RequestType } from '@ruimte/contracts';
import { act } from 'react';
import { useComputer } from '@/computer/computer';
import { computerPictureDialog } from '@/computer/picture-dialog';
import { currentEndpointId } from '@/state/current-endpoint';
import { enterWorkspace } from '@/workspace/connections';
import { chatInfoOf } from '../../testing/chat-info';
import { openChatPage } from '../../testing/chat-page';
import { clickOn, layOutChat, until, type Mounted } from '../../testing/dom';
import { buttonNamed, buttonWithText, installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { claudeProvider } from '../../testing/fake-provider';
import { FAKE_PROJECT } from '../../testing/fake-workspace';
import { machineBridge } from '../../testing/machine-bridge';
import { chatView } from '../../testing/project-fixtures';

const MAIL = { name: 'Mail', bundleId: 'com.apple.mail' };
const MAIL_STATE = 'app\tMail\tcom.apple.mail\t812\ntree\t[4] Button "New Message" (10,10 20x20)\ntree\t[9] TextField "Subject" (10,40 200x20)';
const REMINDERS_STATE = 'app\tReminders\tcom.apple.reminders\t900';

const CANVAS: ProjectCanvasView = {
    kind: 'canvas',
    id: 'main',
    name: 'Board',
    nodes: [{ id: 'chat-invoices', kind: 'chat', title: 'Invoice follow-ups', x: 0, y: 0, w: 400, h: 300 }],
    texts: [],
    edges: [],
    layouts: []
};

const PICTURE = {
    image: 'AAAA',
    stamp: 'a1',
    width: 1280,
    height: 800,
    scale: 2,
    title: 'Inbox',
    cursor: { x: 0.5, y: 0.5, state: 'click' },
    still: false
} satisfies ComputerFrame['picture'];

let views = 0;
let chatId = '';
let machine: FakeMachine;
let page: Mounted;
let close: () => Promise<void>;
let restores: (() => void)[] = [];
let calls = 0;

function call(tool: string, input: Record<string, unknown>, output: string | null, state: 'running' | 'done' | 'error' = 'done'): ChatItem {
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

const LOOK = () => call('computer_state', { app: 'Mail' }, MAIL_STATE);
const CLICK = () => call('computer_act', { action: 'click', app: 'Mail', element: 4 }, 'done\tclick\tMail\ntarget\tButton\tNew Message\t-\tInbox');

async function openChat(items: ChatItem[], options: { frame?: ComputerFrame; features?: RequestType[]; thisMachine?: boolean } = {}): Promise<void> {
    views += 1;
    chatId = `chat-card${views}`;
    machine = new FakeMachine();
    machine.answer('provider.list', () => ({ providers: [claudeProvider({ chat: true, terminal: true, hooks: true })] }));
    machine.answer('chat.attach', (payload) => ({ info: chatInfoOf(payload.chatId), items, seq: 1 }) as never);
    machine.answer('computer.frame', () => options.frame ?? { locked: false, picture: PICTURE });
    machine.answer('computer.icon', () => ({ image: null }));
    if (options.features) {
        machine.answersOnly(options.features);
    }
    ({ page, close } = await openChatPage(machine, [chatView(chatId), CANVAS], { thisMachine: options.thisMachine ?? false }));
}

async function atWork(patch: Partial<ComputerUseStatus> = {}, mode: 'running' | 'paused' | 'takenOver' = 'running'): Promise<void> {
    const status: ComputerUseStatus = {
        enabled: true,
        present: true,
        running: true,
        accessibility: true,
        screenRecording: true,
        sessions: [{ nodeId: chatId, mode, app: MAIL }],
        ...patch
    };
    await act(async () => useComputer.getState().setStatus(currentEndpointId(), status));
}

function text(): string {
    return page.host.textContent ?? '';
}

/* The large box a card keeps for its window while no picture is in it. */
function placesForAPicture(): number {
    return page.host.querySelectorAll('span.w-32').length;
}

function setWidth(width: number): void {
    const previous = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => width });
    restores.push(() => {
        if (previous) {
            Object.defineProperty(HTMLElement.prototype, 'clientWidth', previous);
        } else {
            Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
        }
    });
}

beforeEach(() => {
    const bitmaps = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
    Object.defineProperty(globalThis, 'createImageBitmap', { configurable: true, value: async () => ({ width: 1, height: 1, close: () => undefined }) });
    restores = [
        layOutChat(),
        () => {
            if (bitmaps) {
                Object.defineProperty(globalThis, 'createImageBitmap', bitmaps);
            } else {
                Reflect.deleteProperty(globalThis, 'createImageBitmap');
            }
        }
    ];
    setWidth(800);
});

afterEach(async () => {
    await act(async () => useComputer.getState().forget(currentEndpointId()));
    await close();
    for (const restore of restores.reverse()) {
        restore();
    }
});

describe('the card of what an agent does in the apps of a Mac', () => {
    test('shows its window, what it did and what it does now, and asks for the next picture by the last', async () => {
        await openChat([LOOK(), CLICK(), call('computer_act', { action: 'type', app: 'Mail', element: 9, text: 'Final headcount' }, null, 'running')]);
        await atWork();
        await until(() => machine.requests('computer.frame').length > 1);
        expect(text()).toContain('Clicked New Message');
        expect(text()).toContain('Typing in Subject');
        expect(text()).not.toContain('Final headcount');
        expect(page.host.querySelector('[role="img"][aria-label="Inbox"]')).not.toBeNull();
        expect(machine.requests('computer.frame').slice(0, 2)).toEqual([
            { nodeId: chatId, width: 1280 },
            { nodeId: chatId, width: 1280, since: 'a1' }
        ]);
        expect(machine.requests('computer.icon')).toEqual([{ app: MAIL.bundleId }]);
    });

    test('never names a menu item by a title typed in an earlier card', async () => {
        await openChat([
            call('computer_act', { action: 'type', app: 'Mail', element: 9, text: 'Garden budget' }, 'done\ttype\tMail'),
            { id: 'next', kind: 'user', createdAt: calls + 1, turnId: null, text: 'Go on', attachments: [] } as unknown as ChatItem,
            call('computer_menu', { app: 'Mail' }, 'done\tmenu\tMail\nmenu\t  [7] Garden budget\nmenu\t  [8] Zoom'),
            call('computer_menu', { app: 'Mail', item: ['8'] }, 'done\tmenu\tMail\ndetail\tmenu\tWindow > Zoom'),
            call('computer_menu', { app: 'Mail', item: ['7'] }, null, 'running')
        ]);
        await atWork();
        expect(text()).toContain('Window > Zoom');
        expect(text()).not.toContain('Garden budget');
    });

    test('thinks between two calls, and marks the app it moved to', async () => {
        await openChat([LOOK(), call('computer_state', { app: 'Reminders' }, REMINDERS_STATE)]);
        await atWork();
        expect(text()).toContain('Thinking');
        expect(text()).toContain('Switched to Reminders');
    });

    test('shows the last thing it did once the agent is done, and opens into the rest, without asking for a picture', async () => {
        await openChat([LOOK(), CLICK(), call('computer_state', { app: 'Reminders' }, REMINDERS_STATE)]);
        expect(text()).toContain('Mail and Reminders');
        expect(text()).toContain('3 steps');
        expect(text()).not.toContain('failed');
        expect(text()).not.toContain('Clicked New Message');
        await clickOn([...page.host.querySelectorAll('button')].find((button) => button.textContent?.includes('Mail and Reminders'))!);
        expect(text()).toContain('Clicked New Message');
        expect(machine.requests('computer.frame')).toEqual([]);
    });

    test('keeps the last picture of the window once the agent is done', async () => {
        await openChat([LOOK()]);
        await atWork();
        await until(() => page.host.querySelector('[role="img"][aria-label="Inbox"]') !== null);
        await atWork({ sessions: [] });
        expect(text()).toContain('1 step');
        expect(buttonWithText('Stop', page.host)).toBeNull();
        expect(page.host.querySelector('[role="img"][aria-label="Inbox"]')).not.toBeNull();
    });

    test('shows the icon of the app once the agent is done, where no picture of its window came', async () => {
        await openChat([LOOK()], { frame: { locked: false, picture: { ...PICTURE, image: null } } });
        await atWork();
        await until(() => page.host.querySelector('[role="img"][aria-label="Inbox"]') !== null);
        await atWork({ sessions: [] });
        expect(text()).toContain('1 step');
        expect(page.host.querySelector('[role="img"][aria-label="Inbox"]')).toBeNull();
        expect(placesForAPicture()).toBe(0);
    });

    test('shows the icon of the app it ended in, also when it used that one before another', async () => {
        await openChat([LOOK(), call('computer_state', { app: 'Reminders' }, REMINDERS_STATE), CLICK()]);
        expect(machine.requests('computer.icon')).toEqual([{ app: MAIL.bundleId }]);
    });

    test('keeps the icon of the app in the place of the window while the machine has nothing to show', async () => {
        await openChat([LOOK()], { frame: { locked: false, picture: null } });
        await atWork();
        await until(() => machine.requests('computer.frame').length > 0);
        expect(placesForAPicture()).toBe(1);
        expect(buttonNamed('Show larger', page.host)).toBeNull();
    });

    test('goes on over a command and a short reply, and opens into them in order', async () => {
        const said = { id: 'said', kind: 'assistant', createdAt: 0, turnId: null, text: 'Now the **reminders**.', streaming: false } as ChatItem;
        const done = { ...said, id: 'done', text: 'All checked.' } as ChatItem;
        const shell = { ...call('x', { command: 'ls reports' }, 'exit 1', 'error'), name: 'Bash' } as ChatItem;
        await openChat([LOOK(), shell, CLICK(), said, call('computer_state', { app: 'Reminders' }, REMINDERS_STATE), done]);
        expect(text()).toContain('3 steps, 1 other tool call');
        expect(text()).toContain('1 failed');
        expect(text()).toContain('Now the reminders.Switched to Reminders');
        expect(text()).not.toContain('ls reports');

        await clickOn([...page.host.querySelectorAll('button')].find((button) => button.textContent?.includes('Mail and Reminders'))!);
        const words = ['Read the window', 'ls reports', 'Clicked New Message', 'Now the reminders.', 'Switched to Reminders', 'All checked.'];
        const places = words.map((word) => text().indexOf(word));
        expect(places.every((place, i) => place > (places[i - 1] ?? -1))).toBe(true);
    });

    test('shows what the agent said last while it is at work, and opens for a command it ran besides', async () => {
        const said = { id: 'said', kind: 'assistant', createdAt: 0, turnId: null, text: 'Now the subject.', streaming: false } as ChatItem;
        const shell = { ...call('x', { command: 'ls reports' }, ''), name: 'Bash' } as ChatItem;
        const typing = call('computer_act', { action: 'type', app: 'Mail', element: 9, text: 'Hi' }, null, 'running');
        const turn = { id: 't1', kind: 'turn', createdAt: 0, state: 'running', endedAt: null, costUsd: 0 } as ChatItem;
        const items = [turn, { ...typing, id: 'first', state: 'done' }, shell, said, typing];
        await openChat(items.map((item) => ({ ...item, turnId: 't1' }) as ChatItem));
        await atWork();
        expect(text()).toContain('Now the subject.');
        expect(text()).not.toContain('ls reports');
        const toggle = (open: boolean) => page.host.querySelector(`[role="group"][aria-label="Computer Use"] button[aria-expanded="${open}"]`);
        await clickOn(toggle(false));
        expect(text()).toContain('ls reports');
        await clickOn(toggle(true));

        await atWork({ waitingFor: [{ nodeId: chatId, bundleId: MAIL.bundleId, holder: null }] });
        expect(text()).not.toContain('ls reports');
        await clickOn(toggle(false));
        expect(text()).toContain('ls reports');
    });

    test('closes the large picture for a wait, and leaves it closed after the answer', async () => {
        await openChat([LOOK()]);
        await atWork();
        await until(() => page.host.querySelector('button[aria-label="Show larger"]:not(:disabled)') !== null);
        await clickOn(page.host.querySelector('button[aria-label="Show larger"]'));
        expect(document.querySelector('[role="dialog"]')).not.toBeNull();

        await atWork({ waitingFor: [{ nodeId: chatId, bundleId: MAIL.bundleId, holder: null }] });
        await until(() => document.querySelector('[role="dialog"]') === null);
        await atWork();
        await until(() => page.host.querySelector('button[aria-label="Show larger"]:not(:disabled)') !== null);
        expect(document.querySelector('[role="dialog"]')).toBeNull();
    });

    test('closes the large picture when the window goes on to another project', async () => {
        await openChat([LOOK()]);
        await atWork();
        await until(() => page.host.querySelector('button[aria-label="Show larger"]:not(:disabled)') !== null);
        await clickOn(page.host.querySelector('button[aria-label="Show larger"]'));
        expect(document.querySelector('[role="dialog"]')).not.toBeNull();

        const summary = { ...FAKE_PROJECT, projectId: 'project-other', name: 'Other' };
        const project = { version: 3 as const, rev: 1, name: summary.name, color: summary.color, views: [], shared: [] };
        machine.answer('project.open', () => ({ summary, document: project, local: { activeViewId: null, views: {} } }));
        await act(async () => {
            await enterWorkspace(currentEndpointId(), { projectId: summary.projectId });
        });
        await until(() => document.querySelector('[role="dialog"]') === null);

        // One asked for in the project before, whose dialog was still loading.
        await act(async () => computerPictureDialog.set({ run: 'before', project: 'elsewhere', picture: { frame: null, video: null } }));
        expect(document.querySelector('[role="dialog"]')).toBeNull();
        await act(async () => computerPictureDialog.set(null));
    });

    test('keeps the large picture open once the agent is done and its card is gone', async () => {
        await openChat([LOOK()]);
        await atWork();
        await until(() => page.host.querySelector('button[aria-label="Show larger"]:not(:disabled)') !== null);
        await clickOn(page.host.querySelector('button[aria-label="Show larger"]'));
        await until(() => document.querySelector('[role="dialog"] [role="img"][aria-label="Inbox"]') !== null);

        await atWork({ sessions: [] });
        await act(async () => machine.emit('chat.event', { chatId, seq: 2, event: { type: 'reset', info: chatInfoOf(chatId), items: [] } }));
        expect(page.host.querySelector('button[aria-label="Show larger"]')).toBeNull();
        expect(document.querySelector('[role="dialog"] [role="img"][aria-label="Inbox"]')).not.toBeNull();
        await act(async () => computerPictureDialog.set(null));
    });

    test('says why a call failed, also once the agent is done', async () => {
        await openChat([LOOK(), call('computer_act', { action: 'click', app: 'Mail', element: 4 }, 'refused app-refused: the button is disabled', 'error')]);
        expect(text()).toContain('Could not click New Message. The app did not accept it');
        expect(text()).toContain('1 failed');
        await atWork();
        expect(text()).toContain('Could not click New Message');
    });

    test('pauses, goes on and stops, and offers to take over at the Mac itself', async () => {
        installDesktop({ machine: machineBridge('local') });
        restores.push(removeDesktop);
        await openChat([LOOK()], { thisMachine: true });
        await atWork();
        machine.answer('computer.control', () => useComputer.getState().statuses[currentEndpointId()]!);
        await clickOn(buttonWithText('Pause', page.host)!);
        await clickOn(buttonWithText('Take over', page.host)!);
        await atWork({}, 'paused');
        expect(text()).toContain('Paused');
        await clickOn(buttonWithText('Resume', page.host)!);
        await atWork({}, 'takenOver');
        expect(text()).toContain('You have control');
        expect(text()).toContain('The agent continues 5 seconds after you leave the app.');
        expect(buttonWithText('Take over', page.host)).toBeNull();
        await clickOn(buttonWithText('Stop', page.host)!);
        await until(() => machine.requests('computer.control').length === 4);
        expect(machine.requests('computer.control').map(({ action, nodeId }) => [action, nodeId])).toEqual(
            ['pause', 'takeOver', 'resume', 'stop'].map((action) => [action, chatId])
        );
    });

    test('keeps its buttons while the agent goes on in a browser, and reads as done unless it is held', async () => {
        const browser = call('browser_run', { url: 'http://localhost/' }, null, 'running');
        await openChat([LOOK(), CLICK(), browser]);
        machine.answer('computer.control', () => useComputer.getState().statuses[currentEndpointId()]!);
        await atWork();
        expect(text()).toContain('Mail2 steps');
        expect(text()).not.toContain('Thinking');
        await clickOn(buttonWithText('Pause', page.host)!);
        await atWork({}, 'paused');
        expect(text()).toContain('Paused');
        await clickOn(buttonWithText('Resume', page.host)!);
        await until(() => machine.requests('computer.control').length === 2);

        await atWork({ sessions: [] });
        expect(buttonWithText('Stop', page.host)).toBeNull();
    });

    test('says the window is on the screen for agents, and brings it here', async () => {
        installDesktop({ machine: machineBridge('local') });
        restores.push(removeDesktop);
        await openChat([LOOK()], { thisMachine: true, frame: { locked: false, picture: { ...PICTURE, agentScreen: true } } });
        await atWork();
        await until(() => text().includes('Agent screen'));
        expect(buttonWithText('Take over', page.host)).toBeNull();
        machine.answer('computer.control', () => useComputer.getState().statuses[currentEndpointId()]!);
        await clickOn(buttonWithText('Bring here', page.host)!);
        await until(() => machine.requests('computer.control').length === 1);
        expect(machine.requests('computer.control')[0]).toEqual({ action: 'takeOver', nodeId: chatId });
    });

    test('offers the screen for agents for a window that stopped drawing, only while it is on', async () => {
        await openChat([LOOK()], { frame: { locked: false, picture: { ...PICTURE, still: true } } });
        await atWork({ agentScreen: { enabled: false, problem: null } });
        await until(() => text().includes('Picture not updating'));
        expect(buttonWithText('Move to agent screen', page.host)).toBeNull();
        await atWork({ agentScreen: { enabled: true, problem: null } });
        machine.answer('computer.control', () => useComputer.getState().statuses[currentEndpointId()]!);
        await clickOn(buttonWithText('Move to agent screen', page.host)!);
        await until(() => machine.requests('computer.control').length === 1);
        expect(machine.requests('computer.control')[0]).toEqual({ action: 'toAgentScreen', nodeId: chatId });
    });

    test('shrinks to its header while it needs a permission', async () => {
        await openChat([LOOK()]);
        const approval = {
            requestId: 'ask-1',
            nodeId: chatId,
            surface: 'chat' as const,
            nodeTitle: null,
            projectId: null,
            projectName: null,
            app: { name: 'Reminders', bundleId: 'com.apple.reminders' },
            command: 'state',
            createdAt: 1,
            expiresAt: 2
        };
        await act(async () => useComputer.getState().setApprovals(currentEndpointId(), [approval]));
        await atWork();
        const card = page.host.querySelector('[role="group"][aria-label="Computer Use"]')!;
        expect(card.textContent).toContain('Reminders');
        expect(card.textContent).toContain('Needs your permission');
        expect(card.querySelector('[role="img"]')).toBeNull();
        expect(card.textContent).not.toContain('Read the window');
    });

    test('keeps its list open during a wait where a person had it open, with the call that waits in it', async () => {
        await openChat([LOOK(), CLICK(), CLICK(), CLICK(), call('computer_act', { action: 'type', app: 'Mail', text: 'Hello' }, null, 'running')]);
        await atWork();
        const lines = () => page.host.querySelectorAll('li [data-find-field="summary"], li[data-find-field="summary"]').length;
        expect(lines()).toBe(3);
        await clickOn(page.host.querySelector('[role="group"][aria-label="Computer Use"] button[aria-expanded="false"]'));
        expect(lines()).toBe(4);

        await atWork({ waitingFor: [{ nodeId: chatId, bundleId: MAIL.bundleId, holder: null }] });
        expect(lines()).toBe(5);
        await clickOn(page.host.querySelector('[role="group"][aria-label="Computer Use"] button[aria-expanded="true"]'));
        expect(lines()).toBe(0);
    });

    test('keeps the call it was paused at in its list', async () => {
        await openChat([LOOK(), call('computer_act', { action: 'click', app: 'Mail', element: 4 }, null, 'running')]);
        await atWork({}, 'paused');
        expect(text()).toContain('Paused');
        expect(page.host.querySelectorAll('li [data-find-field="summary"], li[data-find-field="summary"]')).toHaveLength(2);
    });

    test('names the chat that has the app it waits for', async () => {
        await openChat([call('computer_act', { action: 'click', app: 'Mail', element: 4 }, null, 'running')]);
        await atWork({
            sessions: [],
            waiting: [chatId],
            waitingFor: [{ nodeId: chatId, bundleId: MAIL.bundleId, holder: { nodeId: 'chat-invoices', title: 'Invoice follow-ups' } }]
        });
        expect(text()).toContain('Waiting, another agent is using Mail');
        expect(buttonNamed('Invoice follow-ups', page.host.querySelector('[role="group"][aria-label="Computer Use"]')!)).not.toBeNull();
        expect(machine.requests('computer.frame')).toEqual([]);
    });

    test('says the Mac is locked, and nothing about going on by itself', async () => {
        await openChat([LOOK(), call('computer_state', { app: 'Mail' }, 'refused desktop-unavailable: The Mac is locked', 'error')], {
            frame: { locked: true, picture: null }
        });
        await until(() => text().includes('The Mac is locked'));
    });

    test('keeps the actions and the buttons on a machine that sends no picture, and asks to update it', async () => {
        await openChat([LOOK(), CLICK()], { features: ['computer.status', 'computer.control'] });
        await atWork();
        expect(placesForAPicture()).toBe(0);
        expect(text()).toContain('to see the window here.');
        expect(text()).toContain('Clicked New Message');
        expect(buttonWithText('Pause', page.host)).not.toBeNull();
        expect(buttonWithText('Take over', page.host)).toBeNull();
        expect(machine.requests('computer.frame')).toEqual([]);
        expect(machine.requests('computer.icon')).toEqual([]);
    });

    test('shows only the last actions until it opens, and a sharper picture when that is enlarged', async () => {
        await openChat([LOOK(), CLICK(), CLICK(), CLICK(), CLICK()]);
        await atWork();
        await until(() => page.host.querySelector('[role="img"][aria-label="Inbox"]') !== null);
        expect(text()).toContain('2 earlier actions');
        expect(text()).not.toContain('Read the window');
        await clickOn(page.host.querySelector('[role="group"][aria-label="Computer Use"] button[aria-expanded="false"]'));
        expect(text()).toContain('Read the window');

        await clickOn(buttonNamed('Show larger', page.host));
        await until(() => machine.requests('computer.frame').at(-1)!.width === 1600);
        expect(document.querySelector('[role="dialog"] [role="img"][aria-label="Inbox"]')).not.toBeNull();
    });
});
