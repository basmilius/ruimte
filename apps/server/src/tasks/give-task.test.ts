import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ManualClock } from '@adecore/agents/testing';
import { isCanvasView, standaloneOf, type ChatSubagentItem, type ChatTurnItem, type ProjectCanvasView, type Task } from '@ruimte/contracts';
import { leadIdle } from '../chat/lead-chat-test-helpers.ts';
import type { ProjectStore } from '../projects/project-store.ts';
import { canvasContent } from '../testing/canvas-content.ts';
import { bootTestDaemon, invokeTool, releasedProject, turnsOf, stopAll, type TestDaemon } from '../testing/test-daemon.ts';
import { nextLine } from '../tools/task-tools.ts';

/* A lead, a chat and a terminal of the person's own and a note: everything a task may not go to. */
const CONTENT = canvasContent([
    { id: 'chat-lead', kind: 'chat', title: 'Lead', x: 0, y: 0, w: 560, h: 640, provider: 'claude' },
    { id: 'chat-other', kind: 'chat', title: 'Notes of a person', x: 600, y: 0, w: 560, h: 640, provider: 'claude' },
    { id: 'term-own', kind: 'terminal', title: 'Shell', x: 0, y: 700, w: 560, h: 360 },
    { id: 'note-1', kind: 'note', title: 'A note', x: 600, y: 700, w: 320, h: 200 }
]);

let root: string;
let home: string;
let folder: string;
let store: ProjectStore;
let projectId: string;
let clock: ManualClock;
let running: TestDaemon[];

beforeEach(async () => {
    ({ root, home, folder, store, projectId } = await releasedProject('ruimte-give-task-', CONTENT));
    clock = new ManualClock();
    running = [];
});

afterEach(() => stopAll(running, store, root));

async function boot(): Promise<TestDaemon> {
    const daemon = await bootTestDaemon({ home, store, clock });
    running.push(daemon);
    return daemon;
}

function turnsFor(daemon: TestDaemon, chatId: string, taskId: string): ChatTurnItem[] {
    return turnsOf(daemon, chatId).filter((turn) => (turn.taskIds ?? []).includes(taskId));
}

/* An agent the lead opens without a task, as a chat that is asked something later. */
async function opened(daemon: TestDaemon, prompt: string, terminal = false): Promise<string> {
    const [line] = await invokeTool(daemon, 'chat-lead', 'agent_start', { cli: 'claude', terminal, prompt });
    const childId = line!.split('\t')[0]!;
    await daemon.until(() => (terminal ? daemon.sessions.get(childId) !== undefined : daemon.chats.get(childId) !== undefined));
    return childId;
}

async function give(daemon: TestDaemon, childId: string, input: Record<string, unknown>): Promise<{ lines: string[]; taskId: string }> {
    const lines = await invokeTool(daemon, 'chat-lead', 'task_new', { id: childId, ...input });
    return { lines, taskId: lines[0]!.split('\t')[1]! };
}

function taskOf(daemon: TestDaemon, taskId: string): Task {
    return daemon.tasks.get(taskId)!;
}

describe('a follow-up task for a chat that stands on no canvas', () => {
    async function followedUp(daemon: TestDaemon, childId: string): Promise<void> {
        const { lines, taskId } = await give(daemon, childId, { prompt: 'check the colors' });
        expect(lines[0]).toBe(`task\t${taskId}\t${childId}\tnow`);

        await daemon.until(() => taskOf(daemon, taskId).wake === 'sent');
        await daemon.worker.settled();
        expect(taskOf(daemon, taskId).result?.text).toContain('check the colors');
        expect(turnsFor(daemon, 'chat-lead', taskId)).toHaveLength(1);
    }

    /* The lead with a line to a design on its canvas, whose first chat is the person's. */
    async function withDesign(daemon: TestDaemon): Promise<void> {
        await store.mutate(projectId, (content) => {
            const main = content.views.find((view): view is ProjectCanvasView => isCanvasView(view))!;
            const design = { id: 'design-1', kind: 'design', title: 'Board', x: 1200, y: 0, w: 560, h: 640, provider: 'claude', path: 'board' } as const;
            const edge = { id: 'edge-1', from: 'chat-lead', to: 'design-1' };

            return {
                content: { ...content, views: [{ ...main, nodes: [...main.nodes, design], edges: [...main.edges, edge] }] },
                result: undefined
            };
        });
        await leadIdle(daemon, folder);
    }

    test('reaches the chat the lead opened in a design with a task', async () => {
        const daemon = await boot();
        await withDesign(daemon);
        const [line] = await invokeTool(daemon, 'chat-lead', 'agent_start', { cli: 'claude', view: 'design-1', task: 'Header', prompt: 'a header' });
        const [childId = '', , , , , first = ''] = line!.split('\t');
        await daemon.until(() => taskOf(daemon, first).wake === 'sent');
        await daemon.worker.settled();

        await followedUp(daemon, childId);
    });

    test('reaches an agent whose node a person made a view of its own', async () => {
        const daemon = await boot();
        await leadIdle(daemon, folder);
        const childId = await opened(daemon, 'look around');
        await daemon.until(() => turnsOf(daemon, childId).some((turn) => turn.state === 'done'));
        await store.mutate(projectId, (content) => {
            const main = content.views.find((view): view is ProjectCanvasView => isCanvasView(view))!;
            const node = main.nodes.find((candidate) => candidate.id === childId)!;
            const canvas = {
                ...main,
                nodes: main.nodes.filter((candidate) => candidate !== node),
                edges: main.edges.filter((edge) => edge.from !== childId && edge.to !== childId)
            };

            return {
                content: { ...content, views: [canvas, { kind: 'chat', id: childId, name: node.title, node: standaloneOf(node) }] },
                result: undefined
            };
        });

        await followedUp(daemon, childId);
    });

    test("never reaches a design's chat the lead did not open, and the refusal lists the one it did", async () => {
        const daemon = await boot();
        await withDesign(daemon);
        const [line] = await invokeTool(daemon, 'chat-lead', 'agent_start', { cli: 'claude', view: 'design-1', title: 'Header', prompt: 'a header' });
        const childId = line!.split('\t')[0]!;
        const { lines } = await give(daemon, 'design-1', { prompt: 'check the colors' });

        expect(lines[0]).toStartWith('refused\tnot-yours\t');
        expect(lines[1]).toBe(`node\t${childId}\tchat\tHeader`);
    });
});

describe('a task given to an agent that is already open', () => {
    test('runs in a turn of its own and wakes the chat that gave it exactly once', async () => {
        const daemon = await boot();
        await leadIdle(daemon, folder);
        const childId = await opened(daemon, 'look around');
        await daemon.until(() => turnsOf(daemon, childId).some((turn) => turn.state === 'done'));

        const { lines, taskId } = await give(daemon, childId, { prompt: 'check the note', title: 'The note' });
        expect(lines).toEqual([`task\t${taskId}\t${childId}\tnow`, nextLine(false)]);

        await daemon.until(() => taskOf(daemon, taskId).wake === 'sent');
        await daemon.worker.settled();

        // One turn in the child for the task, and one in the lead about its result.
        expect(turnsFor(daemon, childId, taskId)).toHaveLength(1);
        expect(turnsFor(daemon, 'chat-lead', taskId)).toHaveLength(1);
        const task = taskOf(daemon, taskId);
        expect([task.status, task.parentId, task.childId, task.title]).toEqual(['done', 'chat-lead', childId, 'The note']);
        expect(task.result?.text).toContain('echo: check the note');
        expect(turnsFor(daemon, 'chat-lead', taskId)[0]?.label).toBe('The note');
        // Nothing owed any more, so no second wake is waiting anywhere.
        expect(daemon.outbox.list()).toEqual([]);
    });

    test('waits for the turn the agent is in and settles on the turn it opens, never on the one in its way', async () => {
        const daemon = await boot();
        await leadIdle(daemon, folder);
        // `slow` keeps the child's first turn open, the way a person's prompt waits for one that runs.
        const childId = await opened(daemon, 'slow');
        await daemon.until(() => daemon.chats.get(childId)?.info.activeTurnId !== null);

        const { lines, taskId } = await give(daemon, childId, { prompt: 'check the note' });
        expect(lines[0]).toBe(`task\t${taskId}\t${childId}\twaiting`);
        expect(daemon.outbox.list().map((entry) => entry.kind)).toEqual(['give-task']);
        expect(taskOf(daemon, taskId).status).toBe('open');

        // The turn it was in ends without an answer; that is not the task's result.
        daemon.chats.cancel(childId);
        await daemon.until(() => taskOf(daemon, taskId).wake === 'sent');
        await daemon.worker.settled();

        const task = taskOf(daemon, taskId);
        expect(task.status).toBe('done');
        expect(task.result?.text).toContain('echo: check the note');
        expect(turnsFor(daemon, childId, taskId)).toHaveLength(1);
        expect(turnsFor(daemon, 'chat-lead', taskId)).toHaveLength(1);
    });

    test('to a child that finished the task it was opened with, runs it again on a row of its own in the thread that gave it', async () => {
        const daemon = await boot();
        await leadIdle(daemon, folder);
        const [line] = await invokeTool(daemon, 'chat-lead', 'agent_start', { cli: 'claude', task: 'Survey', prompt: 'look around' });
        const [childId = '', , , , , first = ''] = line!.split('\t');
        await daemon.until(() => taskOf(daemon, first).wake === 'sent');
        await daemon.worker.settled();
        const rows = (): ChatSubagentItem[] =>
            (daemon.chats.get('chat-lead')?.thread.list() ?? []).filter((item): item is ChatSubagentItem => item.kind === 'subagent');
        expect(rows().map((row) => row.status)).toEqual(['done']);

        // `slow` keeps the new turn open, so the child is caught while it works on the second task.
        const { taskId: second } = await give(daemon, childId, { prompt: 'slow', title: 'Second look' });
        await daemon.until(() => turnsFor(daemon, childId, second).some((turn) => turn.state === 'running'));

        expect(rows().map((row) => [row.id, row.childId, row.status, row.finishedAt === null])).toEqual([
            [`task-${first}`, childId, 'done', false],
            [`task-${second}`, childId, 'running', true]
        ]);
        expect(daemon.chats.get(childId)?.info.status).toBe('running');
        expect([taskOf(daemon, first).status, taskOf(daemon, second).status]).toEqual(['done', 'open']);
    });

    test('is refused while that agent still works on one, naming the task in its way', async () => {
        const daemon = await boot();
        await leadIdle(daemon, folder);
        const childId = await opened(daemon, 'slow');
        await daemon.until(() => daemon.chats.get(childId)?.info.activeTurnId !== null);
        const { taskId } = await give(daemon, childId, { prompt: 'check the note', title: 'The note' });

        const refused = await invokeTool(daemon, 'chat-lead', 'task_new', { id: childId, prompt: 'and the other one' });
        expect(refused[0]).toBe(
            `refused\ttask-running\t${childId} is working on the task "The note" and takes one at a time; wait for its result, which wakes you`
        );
        expect(refused[1]).toContain(taskId);
        // Nothing was written for the second call: one agent holds one task.
        expect(daemon.tasks.involving(childId)).toHaveLength(1);
    });

    test('is refused for an agent the caller did not open, whichever lines run between them, and for a node that runs no agent', async () => {
        const daemon = await boot();
        await leadIdle(daemon, folder);
        await invokeTool(daemon, 'chat-lead', 'link_new', { to: 'chat-other' });

        const refused = await invokeTool(daemon, 'chat-lead', 'task_new', { id: 'chat-other', prompt: 'check the note' });
        expect(refused[0]).toBe('refused\tnot-yours\tchat-other is not a node you opened; a task only goes to an agent you opened yourself');
        const note = await invokeTool(daemon, 'chat-lead', 'task_new', { id: 'note-1', prompt: 'check the note' });
        expect(note[0]).toBe('refused\tnot-an-agent\tnote-1 is a note node; only a terminal or a chat has an agent that could take a task');
        expect([...daemon.tasks.involving('chat-other'), ...daemon.tasks.involving('note-1')]).toEqual([]);
        expect(daemon.outbox.list()).toEqual([]);
    });

    test('is refused for a terminal it opened, since nothing is typed into a shell', async () => {
        const daemon = await boot();
        await leadIdle(daemon, folder);
        const childId = await opened(daemon, 'look around', true);

        const refused = await invokeTool(daemon, 'chat-lead', 'task_new', { id: childId, prompt: 'check the note' });
        expect(refused[0]).toBe(
            `refused\tnot-a-chat\t${childId} is a terminal node: a task has to start a turn, and nothing is typed into a shell a person can type in`
        );
        expect(daemon.tasks.involving(childId)).toEqual([]);
    });

    test('is refused for a node whose agent the machine has not started yet', async () => {
        const daemon = await boot();
        await leadIdle(daemon, folder);
        // With the worker stopped, the node is on the canvas while its start is still owed.
        daemon.worker.stop();
        const [line] = await invokeTool(daemon, 'chat-lead', 'agent_start', { cli: 'claude', prompt: 'look around' });
        const childId = line!.split('\t')[0]!;
        expect(daemon.chats.get(childId)).toBeUndefined();

        const refused = await invokeTool(daemon, 'chat-lead', 'task_new', { id: childId, prompt: 'check the note' });
        expect(refused[0]).toBe(`refused\tno-agent\t${childId} runs no agent yet: nothing was started in it, so there is no turn a task could open`);
        expect(daemon.tasks.involving(childId)).toEqual([]);
    });
});

describe('task recovery between durable writes', () => {
    test('recovers lost workflow ownership before a background task marker was written', async () => {
        const daemon = await boot();
        await daemon.chats.create({ chatId: 'chat-lead', provider: 'claude', cwd: folder });
        await daemon.chats.create({ chatId: 'chat-other', provider: 'claude', cwd: folder });
        const child = daemon.chats.get('chat-other')!;
        child.upsertItems([
            { id: 'main', turnId: 'main', kind: 'turn', createdAt: 2, endedAt: 3, state: 'done', costUsd: 0 },
            { id: 'answer', turnId: 'main', kind: 'assistant', createdAt: 2, text: 'The work is launched.', streaming: false, parentToolUseId: null },
            {
                id: 'workflow',
                turnId: 'main',
                kind: 'tool',
                createdAt: 2,
                toolUseId: 'workflow',
                name: 'Workflow',
                input: {},
                output: 'launched',
                state: 'running',
                parentToolUseId: null
            }
        ]);
        await daemon.chats.save('chat-other');
        expect((await daemon.chats.storedBackground('chat-other')).items.map((item) => item.id)).toEqual(['workflow']);
        // The chat survived the crash, but the coordinator had not saved its background marker yet.
        const task = await daemon.tasks.open({ projectId, parentId: 'chat-lead', childId: 'chat-other', title: 'Workflow result', prompt: 'go' }, 1);
        expect(task.background).toBeUndefined();
        await daemon.stop();
        running = [];

        const recovered = await boot();
        expect(recovered.tasks.get(task.id)).toMatchObject({ status: 'failed', result: { source: 'exit' } });
        expect(recovered.tasks.get(task.id)?.result?.text).toContain('Workflow');
        expect(recovered.chats.get('chat-other')?.preambles.join('\n')).toContain('will not send a result');
        await recovered.until(() => recovered.tasks.get(task.id)?.wake === 'sent');
        await recovered.worker.settled();
        expect(turnsFor(recovered, 'chat-lead', task.id)).toHaveLength(1);
        await recovered.stop();
        running = [];

        const again = await boot();
        await again.worker.settled();
        await again.chats.create({ chatId: 'chat-lead', provider: 'claude', cwd: folder });
        expect(turnsFor(again, 'chat-lead', task.id)).toHaveLength(1);
        expect(again.tasks.get(task.id)?.status).toBe('failed');
    });

    test('recreates a missing completion wake and never repeats a recorded parent turn', async () => {
        const daemon = await boot();
        await daemon.chats.create({ chatId: 'chat-lead', provider: 'claude', cwd: folder });
        const task = await daemon.tasks.open({ projectId, parentId: 'chat-lead', childId: 'chat-other', title: 'Result', prompt: 'go' }, 1);
        await daemon.tasks.settle(task.id, 'done', { text: 'saved result', source: 'done', at: 2 }, 2);
        await daemon.stop();
        running = [];
        const recovered = await boot();
        expect(recovered.outbox.list().filter((entry) => entry.kind === 'wake-parent')).toHaveLength(1);
        await recovered.until(() => recovered.tasks.get(task.id)?.wake === 'sent');
        await recovered.worker.settled();
        expect(turnsFor(recovered, 'chat-lead', task.id)).toHaveLength(1);
        // A crash after the parent's turn was written but before markWoken.
        await recovered.stop();
        running = [];
        await writeFile(join(home, 'tasks', `${task.id}.json`), JSON.stringify({ ...recovered.tasks.get(task.id), wake: 'pending' }));
        const again = await boot();
        await again.until(() => again.tasks.get(task.id)?.wake === 'sent');
        await again.worker.settled();
        expect(turnsFor(again, 'chat-lead', task.id)).toHaveLength(1);
        expect(again.tasks.get(task.id)?.result?.text).toBe('saved result');
    });

    test('recreates a missing give-task after the task record was saved', async () => {
        const daemon = await boot();
        await daemon.chats.create({ chatId: 'chat-lead', provider: 'claude', cwd: folder });
        await daemon.chats.create({ chatId: 'chat-other', provider: 'claude', cwd: folder });
        const task = await daemon.tasks.open(
            { projectId, parentId: 'chat-lead', childId: 'chat-other', title: 'New work', prompt: 'new work', requiresTaskTurn: true },
            1
        );
        await daemon.stop();
        running = [];
        const recovered = await boot();
        expect(recovered.outbox.list().filter((entry) => entry.kind === 'give-task')).toHaveLength(1);
        await recovered.until(() => recovered.tasks.get(task.id)?.wake === 'sent');
        await recovered.worker.settled();
        expect(turnsFor(recovered, 'chat-other', task.id)).toHaveLength(1);
        expect(turnsFor(recovered, 'chat-lead', task.id)).toHaveLength(1);
        expect(recovered.tasks.get(task.id)?.result?.text).toContain('new work');
    });
});
