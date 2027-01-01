import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { useSubagentSupport, useSubagentView } from '@adecore/agents-react/chat';
import { REQUEST_SCHEMAS, type AgentUsageResult, type ChatInfo, type ProjectView, type RequestType, type Task } from '@ruimte/contracts';
import { act } from 'react';
import { behaviorOf } from '@/commands/behavior';
import { CommandMoment } from '@/commands/moment';
import { LOCAL_ENDPOINT_ID, useEndpoints } from '@/state/endpoints';
import { useTasks } from '@/state/tasks';
import { agentChatDialog } from '@/surface/agent-chat-dialog';
import { foundTextDialog } from '@/surface/found-text';
import { startTaskWatch } from '@/tasks/watch';
import { chatInfoOf, subagentItem } from '../../../testing/chat-info';
import { clickOn, mount, until, type Mounted } from '../../../testing/dom';
import { remoteEndpoint } from '../../../testing/fake-link';
import { connectFakeMachine, FakeMachine } from '../../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../../testing/fake-workspace';

const LEAD: ProjectView = { kind: 'chat', id: 'lead', name: 'Ship offline mode', node: {} };
const ROWS = [
    subagentItem('t1', { id: 'task-task-writer', childId: 'writer', origin: 'ruimte', description: 'Write the queue' }),
    subagentItem('t2', { id: 'task-task-gone', childId: 'gone', origin: 'ruimte', description: 'Map the syncing', status: 'done', finishedAt: 5 })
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
    task('checker', 'Check the versions', 30, { parentId: 'writer' })
];

const USED: AgentUsageResult = {
    at: 100,
    agents: [
        { nodeId: LEAD.id, openedBy: null, title: 'Lead', startedAt: 1, spent: { tokens: 900_000, costUsd: 4.2, partial: false, models: ['claude-opus-5-6'] } },
        { nodeId: 'writer', openedBy: LEAD.id, title: 'Write', startedAt: 20, spent: { tokens: 700_000, costUsd: 3.8, partial: false, models: ['gpt-6'] } }
    ]
};

const APPROVAL = {
    itemId: 'i',
    requestId: 'r',
    kind: 'approval',
    createdAt: 60,
    approval: { toolName: 'Bash', subject: 'bun run move', description: null, command: 'bun run move', canAllowAlways: false }
} as const;

const WORKING = chatInfoOf('writer', { status: 'running', activeTurnId: 'turn', running: true });

function pill(): HTMLElement | undefined {
    return [...page.host.querySelectorAll<HTMLElement>('button')].find((button) => /sub-agents?( done|$)/.test(button.textContent ?? ''));
}

function list(): HTMLElement | null {
    return document.querySelector('[role="dialog"][aria-label="Sub-agents"]');
}

function buttons(): HTMLElement[] {
    return [...(list()?.querySelectorAll('button') ?? [])];
}

function named(label: string): HTMLElement | undefined {
    return buttons().find((button) => button.getAttribute('aria-label') === label);
}

function row(title: string): HTMLElement | undefined {
    return buttons().find((button) => !button.hasAttribute('aria-label') && button.textContent?.includes(title));
}

function confirmStop(): HTMLElement | undefined {
    return [...document.querySelectorAll<HTMLElement>('[role="alertdialog"] button, [role="dialog"] button')].find(
        (button) => button.textContent?.trim() === 'Stop'
    );
}

function offered(): boolean {
    return behaviorOf('chat-agent-tree')!.offered!(new CommandMoment()) !== false;
}

async function open(options: { tasks?: Task[]; infos?: ChatInfo[]; rows?: typeof ROWS; features?: RequestType[] } = {}): Promise<void> {
    const { tasks = TASKS, rows = ROWS, infos = [chatInfoOf(LEAD.id), WORKING, chatInfoOf('checker')] } = options;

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

async function openList(): Promise<void> {
    await until(() => pill() !== undefined);
    await clickOn(pill()!);
    await until(() => list() !== null);
}

beforeEach(() => {
    machine = new FakeMachine();
    machine.answer('agent.usage', () => USED);
});

afterEach(async () => {
    await act(async () => {
        agentChatDialog.set(null);
        foundTextDialog.set(null);
        useSubagentView.setState({ trails: {} });
        useSubagentSupport.setState({ unsupported: {} });
    });
    await page.unmount();
    stopTasks();
    workspace.close();
    useTasks.setState({ byEndpoint: {} });
});

describe('the sub-agents of a chat', () => {
    test('the pill counts the agents under agents, and its list folds the finished ones and the branches', async () => {
        await open();
        await until(() => pill()?.textContent === '1 of 3 sub-agents done');
        // Nothing is read until somebody opens the list.
        expect(machine.requests('agent.usage')).toEqual([]);

        await openList();
        expect(row('Write the queue')).toBeDefined();
        expect(row('Check the versions')).toBeUndefined();
        expect(row('Map the syncing')).toBeUndefined();
        expect(machine.requests('agent.usage')).toEqual([{ nodeId: LEAD.id }]);

        // The count is the button that unfolds the branch, and goes once the rows below say it themselves.
        const branch = named('Sub-agents of Write the queue')!;
        expect(branch.textContent).toBe('+1');
        await clickOn(branch);
        expect(branch.textContent).toBe('');
        expect(row('Check the versions')).toBeDefined();
        expect(list()).not.toBeNull();

        await clickOn(row('1 finished')!);
        expect(row('Map the syncing')).toBeDefined();
    });

    test('a list of finished agents is open at once, with the stopped ones counted apart', async () => {
        const stopped = { status: 'cancelled', settledAt: 60, wake: 'none' } as const;
        await open({ tasks: [TASKS[0]!, task('writer', 'Write the queue', 20, stopped)], infos: [chatInfoOf(LEAD.id)] });
        await openList();

        expect(row('1 finished, 1 stopped')!.getAttribute('aria-expanded')).toBe('true');
        expect(row('Write the queue')).toBeDefined();
        expect(named('Stop Write the queue')).toBeUndefined();
    });

    test('a failed agent stays in sight with what it said', async () => {
        const failed = { status: 'failed', settledAt: 60, wake: 'sent', result: { text: '## The disk went away\nMore', source: 'exit', at: 60 } } as const;
        await open({ tasks: [TASKS[0]!, task('writer', 'Write the queue', 20, failed)], infos: [chatInfoOf(LEAD.id)] });
        await openList();

        expect(row('Write the queue')!.textContent).toContain('The disk went away');
        expect(row('Map the syncing')).toBeUndefined();
    });

    test('one the CLI ran itself that was stopped does not read as failed', async () => {
        const look = { id: 'a', toolUseId: 'look', title: 'Look around', status: 'failed', stopped: true } as const;
        await open({ infos: [chatInfoOf(LEAD.id), { ...WORKING, subagents: [look] }, chatInfoOf('checker')] });
        await openList();
        await clickOn(named('Sub-agents of Write the queue')!);

        expect(row('Look around')!.textContent).toBe('Look around, canceled');
    });

    test('a branch with an agent that waits on a person opens by itself, and shows the wait on its parent once folded', async () => {
        await open({ infos: [chatInfoOf(LEAD.id), WORKING, chatInfoOf('checker', { status: 'needs-you', requests: [APPROVAL] })] });
        await until(() => pill()?.textContent === '1 of 3 sub-agents done, 1 needs you');
        await openList();

        expect(row('Check the versions')!.textContent).toContain('Wants to run: bun run move');
        expect(row('Write the queue')!.textContent).not.toContain('Needs you');

        await clickOn(named('Sub-agents of Write the queue')!);
        expect(row('Check the versions')).toBeUndefined();
        expect(row('Write the queue')!.textContent).toContain('Needs you');
    });

    test('the pill of one agent that waits on a person says so to a screen reader', async () => {
        const waiting = chatInfoOf('writer', { status: 'needs-you', requests: [APPROVAL] });
        await open({ tasks: [TASKS[1]!], infos: [chatInfoOf(LEAD.id), waiting], rows: [ROWS[0]!] });
        await until(() => pill()?.getAttribute('aria-label') === '1 sub-agent, Needs you');
    });

    test('a row opens the chat of its agent, or the result of one that was cleaned up, and closes the list', async () => {
        await open();
        await openList();
        await clickOn(row('Write the queue')!);
        expect(agentChatDialog.get()).toBe('writer');
        await until(() => list() === null);

        await act(async () => agentChatDialog.set(null));
        await openList();
        await clickOn(row('1 finished')!);
        await clickOn(row('Map the syncing')!);
        expect(foundTextDialog.get()).toEqual({ kind: 'result', endpointId: 'fake-machine', taskId: 'task-gone' });
    });

    test('one the CLI runs itself opens under the ones above it, and opens nothing on a machine that cannot read it back', async () => {
        const rows = [
            subagentItem('look', { description: 'Look around' }),
            subagentItem('count', { description: 'Count the files', parentToolUseId: 'spawn-look', native: { agentId: 'a-count' } })
        ];
        await open({ tasks: [], infos: [chatInfoOf(LEAD.id)], rows });
        await openList();
        await clickOn(named('Sub-agents of Look around')!);
        await clickOn(row('Count the files')!);
        expect(Object.values(useSubagentView.getState().trails)).toEqual([
            [
                { toolUseId: 'spawn-look', description: 'Look around' },
                { toolUseId: 'spawn-count', description: 'Count the files' }
            ]
        ]);

        await act(async () => {
            useSubagentView.setState({ trails: {} });
            useSubagentSupport.getState().markUnsupported('fake-machine');
        });
        await openList();
        expect(row('Look around')).toBeUndefined();
        expect(list()!.textContent).toContain('Look around');
        expect(row('Count the files')).toBeDefined();
    });

    test('stopping an agent asks first', async () => {
        machine.answer('agent.children', () => ({ nodeIds: ['checker'] }));
        machine.answer('chat.stopSubagent', () => ({}) as never);
        await open();
        await openList();
        await clickOn(named('Stop Write the queue')!);
        await until(() => confirmStop() !== undefined && list() === null);
        expect(machine.requests('chat.stopSubagent')).toEqual([]);

        await clickOn(confirmStop()!);
        await until(() => machine.requests('chat.stopSubagent').length === 1);
        expect(machine.requests('chat.stopSubagent')).toEqual([{ chatId: LEAD.id, toolUseId: 'spawn-t1', childId: 'writer' }]);
    });

    test('every running agent below another can be stopped, through the one that started it', async () => {
        machine.answer('chat.stopSubagent', () => ({}) as never);
        const look = { id: 'a', toolUseId: 'look', title: 'Look around', status: 'running', native: { agentId: 'a-one' } } as const;
        await open({ infos: [chatInfoOf(LEAD.id), { ...WORKING, subagents: [look] }, chatInfoOf('checker', { status: 'running', activeTurnId: 'turn' })] });
        await openList();
        await clickOn(named('Sub-agents of Write the queue')!);

        // One the CLI runs itself, while the turn of its chat goes on.
        await clickOn(named('Stop Look around')!);
        await until(() => machine.requests('chat.stopSubagent').length === 1);

        // One on a task that the short form of its opener leaves out.
        await clickOn(named('Stop Check the versions')!);
        await until(() => confirmStop() !== undefined);
        await clickOn(confirmStop()!);
        await until(() => machine.requests('chat.stopSubagent').length === 2);
        expect(machine.requests('chat.stopSubagent')).toEqual([
            { chatId: 'writer', toolUseId: 'look' },
            { chatId: 'writer', toolUseId: 'task-task-checker', childId: 'checker' }
        ]);
    });

    test('an agent that one on another machine started is stopped there', async () => {
        const there = new FakeMachine();
        there.answer('agent.children', () => ({ nodeIds: ['deeper'] }));
        there.answer('chat.stopSubagent', () => ({}) as never);
        useEndpoints.getState().add(remoteEndpoint('machine-b', 'MacBook Pro'));
        const disconnect = connectFakeMachine(there, 'machine-b');

        try {
            await open({ tasks: [task('writer', 'Write the queue', 20, { machine: 'machine-b' })], infos: [chatInfoOf(LEAD.id)], rows: [ROWS[0]!] });
            await act(async () => useTasks.getState().putTask('machine-b', task('checker', 'Check the versions', 30, { parentId: 'writer' })));
            await until(() => pill()?.textContent === '0 of 2 sub-agents done');
            await openList();
            await clickOn(named('Sub-agents of Write the queue')!);
            await clickOn(named('Stop Check the versions')!);
            await until(() => confirmStop() !== undefined);
            expect(there.requests('agent.children')).toEqual([{ nodeId: 'checker' }]);

            await clickOn(confirmStop()!);
            await until(() => there.requests('chat.stopSubagent').length === 1);
            expect(there.requests('chat.stopSubagent')).toEqual([{ chatId: 'writer', toolUseId: 'task-task-checker', childId: 'checker' }]);
            expect(machine.requests('chat.stopSubagent')).toEqual([]);
        } finally {
            await act(async () => {
                disconnect();
                useTasks.getState().forget('machine-b');
                useEndpoints.getState().setActive(LOCAL_ENDPOINT_ID);
                useEndpoints.getState().remove('machine-b');
            });
        }
    });

    test('a failed agent below one that finished is in sight, and the pill says it in words', async () => {
        const failed = { status: 'failed', settledAt: 60, wake: 'sent', result: { text: 'No disk', source: 'exit', at: 60 } } as const;
        await open({
            tasks: [task('writer', 'Write the queue', 20, DONE), task('checker', 'Check the versions', 30, { parentId: 'writer', ...failed })],
            infos: [chatInfoOf(LEAD.id)],
            rows: [ROWS[0]!]
        });
        await openList();

        expect(pill()!.getAttribute('aria-label')).toBe('2 sub-agents, failed');
        expect(row('Check the versions')).toBeDefined();

        await clickOn(named('Sub-agents of Write the queue')!);
        expect(row('Check the versions')).toBeUndefined();
        expect(row('Write the queue')!.textContent).toContain('failed');
    });

    test('the command opens the same list, and is not offered for a chat without sub-agents', async () => {
        await open();
        await until(() => pill() !== undefined);
        expect(offered()).toBe(true);
        await act(async () => behaviorOf('chat-agent-tree')!.run());
        await until(() => list() !== null);
        expect(row('Write the queue')).toBeDefined();
    });

    test('a chat without sub-agents has no command for them', async () => {
        await open({ tasks: [], rows: [] });
        expect(pill()).toBeUndefined();
        expect(offered()).toBe(false);
    });

    test('an older machine shows the agents and is never asked for their cost', async () => {
        await open({ features: (Object.keys(REQUEST_SCHEMAS) as RequestType[]).filter((type) => type !== 'agent.usage') });
        await openList();

        expect(row('Write the queue')).toBeDefined();
        expect(machine.requests('agent.usage')).toEqual([]);
    });
});
