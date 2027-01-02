import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { useChats } from '@adecore/agents-react/state';
import type { ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { perform } from '@/action-port/perform';
import { focusedChatId } from '@/chat/focused-chat';
import { useComputer } from '@/computer/computer';
import { useStoredGlances } from '@/design/chat-glances';
import { DesignChats } from '@/design/DesignChats';
import { useSecrets } from '@/secrets/secrets';
import { useAttention } from '@/state/attention';
import { chatSinkFor } from '@/state/chats';
import { currentEndpointId } from '@/state/current-endpoint';
import { activeDesignChat, useDesignChat } from '@/state/design-chat';
import { endpointKey } from '@/state/keys';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, layOutChat, mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const DESIGN: ProjectView = {
    kind: 'design',
    id: 'pricing',
    name: 'Pricing',
    path: 'pricing',
    node: { provider: 'claude' },
    chats: [
        { id: 'pricing-2', name: 'Bold', node: { provider: 'claude' } },
        { id: 'pricing-3', name: 'Dense', node: { provider: 'claude' } }
    ]
};
const CHAT_IDS = ['pricing', 'pricing-2', 'pricing-3'].map((id) => ({ id }));

const STARTED: Record<string, string> = { pricing: '2026-05-01T09:00', 'pricing-2': '2026-06-09T09:00', 'pricing-3': '2026-06-10T09:00' };
const startOf = (chatId: string): number => new Date(STARTED[chatId]!).getTime();

let lines: Record<string, string>;
let machine: FakeMachine;
let workspace: FakeWorkspace;
let mounted: Mounted;
let restoreLayout: () => void;

beforeEach(async () => {
    setSystemTime(new Date('2026-06-10T12:00'));
    useDesignChat.setState({ picked: {}, listing: {} });
    restoreLayout = layOutChat();
    machine = new FakeMachine();
    machine.answer('chat.attach', ({ chatId }) => ({ info: chatInfoOf(chatId, { createdAt: startOf(chatId) }), items: [], seq: 0 }) as never);
    lines = {};
    machine.answer('chat.glances', ({ chatIds }) => ({
        glances: Object.fromEntries(chatIds.map((id) => [id, { startedAt: startOf(id), line: lines[id] }]))
    }));
    workspace = await openFakeWorkspace(machine, { views: [DESIGN] }, { activeViewId: DESIGN.id, views: {} });
    mounted = mount();
});

afterEach(async () => {
    await mounted.unmount();
    workspace.close();
    restoreLayout();
    useChats.setState({ activityByKey: {}, statusByKey: {} });
    useAttention.getState().setUnseen(new Set());
    useDesignChat.setState({ picked: {}, listing: {} });
    useStoredGlances.setState({}, true);
    useSecrets.setState({ proposals: {} });
    useComputer.setState({ approvals: {} });
    setSystemTime();
});

function Column() {
    const picked = useDesignChat((state) => state.picked);

    return <DesignChats designId="pricing" chatId={activeDesignChat({ id: 'pricing', chats: CHAT_IDS }, picked)} focused />;
}

const title = (): string | undefined => mounted.host.querySelector('h2')?.textContent;
const toList = (): HTMLElement | null => mounted.host.querySelector<HTMLElement>('[aria-label^="All chats"]');
const threadOf = (chatId: string): Element | null => mounted.host.querySelector(`[data-chat-body="${chatId}"]`);
const row = (chatId: string): HTMLElement => mounted.host.querySelector<HTMLElement>(`[data-chat-row="${chatId}"] button`)!;

function sections(): [string, string[]][] {
    return [...mounted.host.querySelectorAll('section')].map((section) => [
        section.querySelector('h3')!.textContent,
        [...section.querySelectorAll<HTMLElement>('[data-chat-row]')].map((item) => item.dataset.chatRow!)
    ]);
}

async function report(chatId: string, patch: Parameters<typeof chatInfoOf>[1]): Promise<void> {
    await act(async () => chatSinkFor(currentEndpointId()).status(chatId, chatInfoOf(chatId, { createdAt: startOf(chatId), ...patch })));
}

describe('the chats of a design', () => {
    test('stand by day in place of the thread, and a picked one takes that place back', async () => {
        await mounted.render(<Column />);
        expect(title()).toBe('Dense');
        expect(threadOf('pricing-3')).not.toBeNull();
        expect(machine.requests('chat.glances')).toEqual([]);

        await clickOn(toList());
        await until(() => sections().length === 3);

        expect(title()).toBe('Chats');
        expect(threadOf('pricing-3')).toBeNull();
        expect(sections()).toEqual([
            ['Today', ['pricing-3']],
            ['Yesterday', ['pricing-2']],
            ['Earlier', ['pricing']]
        ]);
        expect(document.activeElement).toBe(row('pricing-3'));

        await clickOn(row('pricing'));

        expect(title()).toBe('Pricing');
        expect(threadOf('pricing')).not.toBeNull();
        expect(sections()).toEqual([]);
    });

    test('leave no chat for a command to act on while the list stands in its place', async () => {
        await mounted.render(<Column />);
        expect(focusedChatId()).toBe('pricing-3');

        await clickOn(toList());
        expect(focusedChatId()).toBeNull();

        await clickOn(row('pricing'));
        expect(focusedChatId()).toBe('pricing');
    });

    test('keep a chat the machine has no record of under the one started after it', async () => {
        machine.answer('chat.glances', () => ({ glances: { 'pricing-2': { startedAt: startOf('pricing-2') } } }));
        await mounted.render(<Column />);
        await clickOn(toList());
        await until(() => sections().length === 2);

        expect(sections()).toEqual([
            ['Today', ['pricing-3']],
            ['Yesterday', ['pricing-2', 'pricing']]
        ]);
    });

    test('offer a new chat over the thread and over the list, and none while the machine is out of reach', async () => {
        const fresh = (): Element | null => mounted.host.querySelector('[aria-label="New chat"]');
        await mounted.render(<Column />);
        expect(fresh()).not.toBeNull();

        await clickOn(toList());
        expect(fresh()).not.toBeNull();

        await act(async () => machine.drop());
        expect(fresh()).toBeNull();
    });

    test('say on the way to the list what another chat does, and in its row', async () => {
        await mounted.render(<Column />);
        expect(toList()?.getAttribute('aria-label')).toBe('All chats');

        await report('pricing', { status: 'running' });
        expect(toList()?.getAttribute('aria-label')).toBe('All chats. Another chat is working');

        await clickOn(toList());
        expect(row('pricing').textContent).toContain('Working');
        expect(row('pricing-3').textContent).not.toContain('Working');
    });

    test('show under a name the last words of the chat, and the new ones after its next turn', async () => {
        lines = { pricing: 'Three columns, one highlighted', 'pricing-2': 'Bold type on black' };
        await mounted.render(<Column />);
        await clickOn(toList());
        await until(() => row('pricing').textContent.includes('Three columns, one highlighted'));
        expect(row('pricing-2').textContent).toContain('Bold type on black');

        const usage = chatInfoOf('pricing').usage;
        await report('pricing', { status: 'running', activeTurnId: 'turn-1', usage });
        lines.pricing = 'Now with a yearly price';
        await report('pricing', { status: 'idle', usage: { ...usage, turns: 1 } });
        await until(() => row('pricing').textContent.includes('Now with a yearly price'));
    });

    test('take the last words away once the chat was cleared', async () => {
        lines = { pricing: 'Three columns, one highlighted' };
        await mounted.render(<Column />);
        await clickOn(toList());
        await until(() => row('pricing').textContent.includes('Three columns, one highlighted'));

        await clickOn(row('pricing'));
        lines = {};
        await clickOn(toList());
        await until(() => !row('pricing').textContent.includes('Three columns, one highlighted'));
    });

    test('take the last words away of a chat cleared while the list is open, which its machine does not tell', async () => {
        lines = { pricing: 'Three columns, one highlighted' };
        await mounted.render(<Column />);
        await clickOn(toList());
        await until(() => row('pricing').textContent.includes('Three columns, one highlighted'));

        lines = {};
        await act(async () => void (await perform('chat.clear', { chatId: 'pricing', force: true })));
        await until(() => !row('pricing').textContent.includes('Three columns, one highlighted'));
    });

    test('are asked for again after a lost link, also in a list that had them, and go with a record that is gone', async () => {
        lines = { pricing: 'Three columns, one highlighted', 'pricing-2': 'Bold type on black' };
        await mounted.render(<Column />);
        await clickOn(toList());
        await until(() => row('pricing').textContent.includes('Three columns, one highlighted'));

        await act(async () => machine.drop());
        machine.answer('chat.glances', () => ({ glances: { 'pricing-2': { startedAt: startOf('pricing-2'), line: 'Now in white' } } }));
        await act(async () => machine.reopen());
        await until(() => row('pricing-2').textContent.includes('Now in white'));
        expect(row('pricing').textContent).not.toContain('Three columns');
    });

    test('give way to the app an agent asks to use, while its chat runs on', async () => {
        lines = { 'pricing-2': 'Bold type on black' };
        await mounted.render(<Column />);
        await report('pricing-2', { status: 'running', activeTurnId: 'turn-1' });
        await act(async () =>
            useComputer.getState().setApprovals(currentEndpointId(), [
                {
                    requestId: 'computer-1',
                    nodeId: 'pricing-2',
                    surface: 'chat',
                    nodeTitle: null,
                    projectId: 'project',
                    projectName: null,
                    app: { name: 'Mail', bundleId: 'com.apple.mail' },
                    command: 'state',
                    createdAt: 1,
                    expiresAt: 9_999_999_999_999
                }
            ])
        );
        expect(toList()?.getAttribute('aria-label')).toBe('All chats. Another chat needs you');

        await clickOn(toList());
        expect(sections()[0]).toEqual(['Needs you', ['pricing-2']]);
        expect(row('pricing-2').textContent).toContain('Let an agent use Mail?');
    });

    test('come once a lost link is back', async () => {
        lines = { pricing: 'Three columns, one highlighted' };
        await mounted.render(<Column />);
        await act(async () => machine.drop());
        await clickOn(toList());
        expect(row('pricing').textContent).not.toContain('Three columns');

        await act(async () => machine.reopen());
        await until(() => row('pricing').textContent.includes('Three columns, one highlighted'));
    });

    test('show the card a chat waits on ahead of its last words', async () => {
        lines = { 'pricing-2': 'Bold type on black' };
        await mounted.render(<Column />);
        await act(async () =>
            useSecrets.getState().setProposals(currentEndpointId(), [
                {
                    requestId: 'secret-1',
                    nodeId: 'pricing-2',
                    projectId: 'project',
                    delivery: 'file',
                    label: 'Stripe test key',
                    reason: 'To test the checkout',
                    replaces: false,
                    createdAt: 1,
                    expiresAt: 9_999_999_999_999
                }
            ])
        );
        await report('pricing-2', { status: 'needs-you' });
        await clickOn(toList());
        await until(() => row('pricing-2').textContent.includes('Stripe test key'));
        expect(row('pricing-2').textContent).not.toContain('Bold type on black');
    });

    test('mark the last words of a chat that finished while nobody looked', async () => {
        lines = { pricing: 'Three columns, one highlighted' };
        await mounted.render(<Column />);
        await act(async () => useAttention.getState().setUnseen(new Set([endpointKey(currentEndpointId(), 'pricing')])));
        await clickOn(toList());
        await until(() => row('pricing').textContent.includes('Three columns, one highlighted'));

        expect(row('pricing').querySelector('[aria-label="Finished while you were away"]')).not.toBeNull();
        expect(row('pricing-2').querySelector('[aria-label="Finished while you were away"]')).toBeNull();
    });

    test('show what a waiting chat asks ahead of its last words', async () => {
        lines = { 'pricing-2': 'Bold type on black' };
        await mounted.render(<Column />);
        await report('pricing-2', {
            status: 'needs-you',
            requests: [
                {
                    requestId: 'r1',
                    itemId: 'q1',
                    kind: 'question',
                    createdAt: 1,
                    question: { questions: [{ id: 'q', header: 'Tiers', question: 'How many tiers?', choices: [], multiSelect: false }] }
                }
            ]
        });
        await clickOn(toList());
        await until(() => sections().length === 3);

        expect(row('pricing-2').textContent).toContain('Asks: How many tiers?');
        expect(row('pricing-2').textContent).not.toContain('Bold type on black');
    });

    test('say that another chat has an error once its last turn failed, never that it is done', async () => {
        await mounted.render(<Column />);
        await act(async () => useAttention.getState().setUnseen(new Set([endpointKey(currentEndpointId(), 'pricing')])));
        await report('pricing', { failure: { at: 1, kind: 'error' } });

        expect(toList()?.getAttribute('aria-label')).toBe('All chats. Another chat has an error');
    });

    test('leave out what the chat in front does itself', async () => {
        await mounted.render(<Column />);
        await report('pricing-3', { status: 'running' });

        expect(toList()?.getAttribute('aria-label')).toBe('All chats');
    });

    test('put a chat that needs a person ahead of one that finished', async () => {
        await mounted.render(<Column />);
        await act(async () => useAttention.getState().setUnseen(new Set([endpointKey(currentEndpointId(), 'pricing')])));
        await report('pricing-2', { status: 'needs-you' });

        expect(toList()?.getAttribute('aria-label')).toBe('All chats. Another chat needs you');

        await clickOn(toList());
        expect(sections()[0]).toEqual(['Needs you', ['pricing-2']]);
    });
});
