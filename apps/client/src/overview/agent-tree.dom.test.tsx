import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { REQUEST_SCHEMAS, type AgentUsageResult, type ChatInfo, type ProjectView, type RequestType, type Task } from '@ruimte/contracts';
import { act } from 'react';
import { foundTextDialog } from '@/palette/found-text';
import { agentChatDialog } from '@/surface/agent-chat-dialog';
import { agentTreeDialog } from '@/surface/agent-tree-dialog';
import { startTaskWatch } from '@/tasks/watch';
import { chatInfoOf, subagentItem } from '../../testing/chat-info';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { dialogTitled } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const LEAD: ProjectView = { kind: 'chat', id: 'lead', name: 'Ship offline mode', node: {} };
const ROWS = [
    subagentItem('t1', { id: 'subagent-task-writer', childId: 'writer', origin: 'ruimte', description: 'Write the queue' }),
    subagentItem('t2', { id: 'subagent-task-gone', childId: 'gone', origin: 'ruimte', description: 'Map the syncing', status: 'done', finishedAt: 5 })
];

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let stopTasks: () => void;

function task(childId: string, title: string, createdAt: number, patch: Partial<Task> = {}): Task {
    return {
        id: `task-${childId}`,
        projectId: 'project-atlas',
        parentId: LEAD.id,
        childId,
        title,
        prompt: title,
        status: 'open',
        result: null,
        createdAt,
        settledAt: null,
        wake: 'pending',
        ...patch
    };
}

const DONE = { status: 'done', settledAt: 50, wake: 'sent', result: { text: '**Found** four places that write', source: 'done', at: 50 } } as const;

const TASKS = [
    task('gone', 'Map the syncing', 10, DONE),
    task('writer', 'Write the queue', 20),
    task('checker', 'Check the versions', 30, { parentId: 'writer' }),
    task('far', 'Test on Linux', 40, { machine: 'studio' })
];

const USED: AgentUsageResult = {
    at: 100,
    agents: [
        { nodeId: LEAD.id, openedBy: null, title: 'Lead', startedAt: 1, spent: { tokens: 900_000, costUsd: 4.2, partial: false, models: ['claude-opus-5-6'] } },
        {
            nodeId: 'gone',
            openedBy: LEAD.id,
            title: 'Map',
            startedAt: 10,
            spent: { tokens: 200_000, costUsd: 1.1, partial: false, models: ['claude-opus-5-6'] }
        },
        { nodeId: 'writer', openedBy: LEAD.id, title: 'Write', startedAt: 20, spent: { tokens: 700_000, costUsd: 3.8, partial: true, models: ['gpt-6'] } },
        { nodeId: 'checker', openedBy: 'writer', title: 'Check', startedAt: 30, spent: { tokens: 1_200_000, costUsd: null, partial: false, models: ['new'] } },
        { nodeId: 'far', openedBy: LEAD.id, title: 'Test', startedAt: 40, spent: null }
    ]
};

const tree = (): HTMLElement | null => dialogTitled('Agents of Ship offline mode');
const lines = (): HTMLElement[] => [...(tree()?.querySelectorAll('li') ?? [])];
const line = (title: string): HTMLElement => lines().find((row) => row.textContent?.includes(title))!;
const press = (row: HTMLElement): Promise<void> => clickOn(row.querySelector('button')!);

async function open(options: { tasks?: Task[]; infos?: ChatInfo[]; rows?: typeof ROWS; features?: RequestType[] } = {}): Promise<void> {
    const { tasks = TASKS, rows = ROWS } = options;
    const infos = options.infos ?? [
        chatInfoOf(LEAD.id),
        chatInfoOf('writer', { status: 'running', activeTurnId: 'turn', running: true }),
        chatInfoOf('checker')
    ];

    if (options.features) {
        machine.answersOnly(options.features);
    }

    machine.answer('chat.list', () => ({ chats: infos }));
    machine.answer('chat.attach', ({ chatId }) => ({
        info: infos.find((info) => info.chatId === chatId) ?? chatInfoOf(chatId),
        items: chatId === LEAD.id ? rows : []
    }));
    machine.answer('task.list', () => ({ tasks }));
    workspace = await openFakeWorkspace(machine, { views: [LEAD] }, { activeViewId: LEAD.id, views: {} });
    stopTasks = startTaskWatch();
    page = mount();
    await page.renderApp();
}

async function openTree(): Promise<void> {
    await act(async () => agentTreeDialog.set({ endpointId: 'fake-machine', chatId: LEAD.id }));
    await until(() => tree() !== null && lines().length > 0);
}

beforeEach(() => {
    machine = new FakeMachine();
    machine.answer('agent.usage', () => USED);
});

afterEach(async () => {
    await act(async () => {
        agentTreeDialog.set(null);
        agentChatDialog.set(null);
        foundTextDialog.set(null);
    });
    await page.unmount();
    stopTasks();
    workspace.close();
});

describe('the agents of a chat and what they cost', () => {
    test('opens from the line over the composer, with every agent under the one that started it and the total on top', async () => {
        await open();
        const pill = () => [...page.host.querySelectorAll('button')].find((button) => button.textContent === '1 of 2 sub-agents done');
        await until(() => pill() !== undefined);
        // Nothing is read until somebody asks for it.
        expect(machine.requests('agent.usage')).toEqual([]);

        await clickOn(pill()!);
        await until(() => tree()?.textContent?.includes('≈ $9.10') === true);

        expect(lines().map((row) => Number(row.getAttribute('aria-level')))).toEqual([1, 2, 2, 3, 2]);
        expect(lines()[0]!.textContent).toContain('This chat');
        expect(line('Map the syncing').textContent).toContain('≈ $1.10');
        expect(line('Map the syncing').textContent).toContain('Found** four places that write');
        expect(line('Write the queue').textContent).toContain('≈ $3.80 and up');
        expect(line('Check the versions').textContent).toContain('1.2M tokens');
        expect(line('Test on Linux').textContent).toContain('Unknown');
        expect(tree()!.textContent).toContain('4 agents · ≈ $9.10 and up · 1 agent without a price · Cost of 1 agent unknown');
        expect(tree()!.textContent).toContain('With a subscription you do not pay this.');
        expect(machine.requests('agent.usage')).toEqual([{ nodeId: LEAD.id }]);
    });

    test('a status that changes reads nothing again, a person who asks does', async () => {
        await open();
        await openTree();
        await until(() => tree()!.textContent!.includes('≈ $4.20'));
        await act(async () => machine.emit('chat.status', { chatId: 'writer', info: chatInfoOf('writer') }));
        expect(machine.requests('agent.usage')).toHaveLength(1);

        await clickOn(tree()!.querySelector('[aria-label="Read the cost again"]')!);
        await until(() => machine.requests('agent.usage').length === 2);
    });

    test('a row opens the hidden chat of an agent, and the result of one that was cleaned up', async () => {
        await open();
        await openTree();
        await press(line('Write the queue'));
        expect(agentChatDialog.get()).toBe('writer');
        expect(agentTreeDialog.get()).toBeNull();

        await act(async () => agentChatDialog.set(null));
        await openTree();
        await clickOn(tree()!.querySelector('[aria-label="Read the result of Map the syncing"]')!);
        expect(foundTextDialog.get()).toEqual({ kind: 'result', endpointId: 'fake-machine', taskId: 'task-gone' });
    });

    test('says what an agent that needs you wants to run', async () => {
        const approval = {
            itemId: 'i',
            requestId: 'r',
            kind: 'approval',
            createdAt: 60,
            approval: { toolName: 'Bash', subject: 'bun run move', description: null, command: 'bun run move', canAllowAlways: false }
        } as const;
        await open({ infos: [chatInfoOf(LEAD.id), chatInfoOf('writer', { status: 'needs-you', requests: [approval] })] });
        await openTree();

        expect(line('Write the queue').textContent).toContain('bun run move');
        expect(line('Write the queue').textContent).toContain('Approval');
    });

    test("lists the CLI's own sub-agents under their chat, whose cost holds them", async () => {
        await open({
            infos: [
                chatInfoOf(LEAD.id, {
                    subagents: [
                        { id: 'own', toolUseId: 'call-own', title: 'Look around', status: 'running' },
                        { id: 'below', toolUseId: 'call-below', title: 'Look deeper', status: 'done', parentToolUseId: 'call-own' }
                    ]
                })
            ],
            tasks: []
        });
        await openTree();

        expect(line('Look around').textContent).toContain('With its chat');
        expect(
            lines()
                .map((row) => Number(row.getAttribute('aria-level')))
                .slice(0, 3)
        ).toEqual([1, 2, 3]);
    });

    test('a chat without agents says so and still has its own cost', async () => {
        machine.answer('agent.usage', () => ({ at: 1, agents: [USED.agents[0]!] }));
        await open({ tasks: [], rows: [] });
        await openTree();
        await until(() => tree()!.textContent!.includes('This chat started no agents.'));

        expect(tree()!.textContent).toContain('0 agents · ≈ $4.20');
    });

    test('shows the agents while the cost is being read, and why it could not be', async () => {
        let refuse: (e: Error) => void = () => undefined;
        machine.answer('agent.usage', () => new Promise((_, reject) => (refuse = reject)) as never);
        await open();
        await openTree();

        expect(tree()!.textContent).toContain('Reading the cost…');
        expect(lines()).toHaveLength(5);

        await act(async () => refuse(new Error('The disk is full')));
        await until(() => tree()!.querySelector('[role="alert"]') !== null);
        expect(tree()!.querySelector('[role="alert"]')!.textContent).toBe('Could not read the cost: The disk is full');
        expect(lines()).toHaveLength(5);
    });

    test('an older machine shows the agents without a cost and is never asked for one', async () => {
        await open({ features: (Object.keys(REQUEST_SCHEMAS) as RequestType[]).filter((type) => type !== 'agent.usage') });
        await openTree();

        expect(lines()).toHaveLength(5);
        expect(tree()!.textContent).toContain('Update Ruimte on this machine to see what a chat cost.');
        expect(tree()!.textContent).not.toContain('≈');
        expect(machine.requests('agent.usage')).toEqual([]);
    });

    test('a long and deep tree draws every row', async () => {
        const deep = Array.from({ length: 60 }, (_, i) => task(`deep-${i}`, `Step ${i}`, i + 1, { parentId: i === 0 ? LEAD.id : `deep-${i - 1}` }));
        machine.answer('agent.usage', () => ({ at: 0, agents: [USED.agents[0]!] }));
        await open({ tasks: deep, rows: [] });
        await openTree();
        await until(() => lines().length === 61);

        expect(lines().at(-1)!.getAttribute('aria-level')).toBe('61');
    });
});
