import { afterEach, beforeEach, expect, test } from 'bun:test';
import { rm } from 'node:fs/promises';
import { ManualClock } from '@adecore/agents/testing';
import type { ChatTurnItem, ProjectContent } from '@ruimte/contracts';
import type { ProjectStore } from '../projects/project-store.ts';
import { bootTestDaemon, releasedProject, invokeTool, type TestDaemon } from '../testing/test-daemon.ts';

function content(): ProjectContent {
    return {
        name: 'repo',
        color: '#123456',
        views: [
            {
                kind: 'canvas',
                id: 'main',
                name: 'Canvas',
                nodes: [
                    { id: 'chat-lead', kind: 'chat', title: 'Lead', x: 0, y: 0, w: 560, h: 640, provider: 'claude' },
                    { id: 'term-other', kind: 'terminal', title: 'Other', x: 0, y: 700, w: 560, h: 360 }
                ],
                texts: [],
                edges: [],
                layouts: []
            }
        ]
    };
}

let root: string;
let store: ProjectStore;
let daemon: TestDaemon;

beforeEach(async () => {
    let home: string;
    ({ root, home, store } = await releasedProject('ruimte-operations-', content()));
    daemon = await bootTestDaemon({ home, store, clock: new ManualClock() });
});

afterEach(async () => {
    await daemon.stop();
    store.closeAll();
    await rm(root, { recursive: true, force: true });
});

function operation(caller: string, id: string): Promise<string[]> {
    return invokeTool(daemon, caller, 'operation_get', { id });
}

function cancel(caller: string, id: string): Promise<string[]> {
    return invokeTool(daemon, caller, 'operation_cancel', { id });
}

function firstTurnDone(chatId: string): boolean {
    return (
        daemon.chats
            .get(chatId)
            ?.thread.list()
            .some((item): item is ChatTurnItem => item.kind === 'turn' && item.state === 'done') === true
    );
}

test('a start with a task is queued until the outbox runs it, running while the task is open, and completed once it is done', async () => {
    // Held, so the start stays owed long enough to be read.
    daemon.worker.stop();
    const [line] = await invokeTool(daemon, 'chat-lead', 'agent_start', { cli: 'claude', terminal: true, task: 'Lexer', prompt: 'fix the lexer' });
    const [child, , , , , taskId] = line!.split('\t');
    const id = `agent.start:${child}`;

    expect(await operation('chat-lead', id)).toEqual([
        `operation\t${id}\tagent.start\tqueued`,
        `agent\t${child}\tqueued\t${taskId}\tits start is owed and runs next`
    ]);

    daemon.worker.start();
    await daemon.worker.settled();
    expect(await operation('chat-lead', id)).toEqual([`operation\t${id}\tagent.start\trunning`, `agent\t${child}\trunning\t${taskId}\tits task is open`]);

    await invokeTool(daemon, child!, 'task_done', { result: 'fixed' });
    // The wake it owes the lead runs before anything is torn down.
    await daemon.until(() => daemon.enqueued.some((work) => work.kind === 'wake-parent'));
    await daemon.worker.settled();
    expect((await operation('chat-lead', id))[0]).toBe(`operation\t${id}\tagent.start\tcompleted`);
});

test('a start without a task is completed once the agent ran its first turn', async () => {
    const [line] = await invokeTool(daemon, 'chat-lead', 'agent_start', { cli: 'claude', prompt: 'say hello' });
    const child = line!.split('\t')[0]!;

    await daemon.worker.settled();
    await daemon.until(() => firstTurnDone(child));

    expect(await operation('chat-lead', `agent.start:${child}`)).toEqual([
        `operation\tagent.start:${child}\tagent.start\tcompleted`,
        `agent\t${child}\tcompleted\t-\tthe start is done: its first turn ended and it waits for a message; whether the work itself is done, it does not say`
    ]);
});

test('a canceled start reads cancelled once its turn stopped, and not completed', async () => {
    const [line] = await invokeTool(daemon, 'chat-lead', 'agent_start', { cli: 'claude', prompt: 'slow' });
    const child = line!.split('\t')[0]!;
    const id = `agent.start:${child}`;

    await daemon.worker.settled();
    await daemon.until(() => daemon.chats.get(child)?.info.status === 'running');

    const [cancelled] = await cancel('chat-lead', id);
    expect(cancelled).toStartWith(`operation\t${id}\tcancelled\t${child}: its turn is told to stop`);
    await daemon.until(() => daemon.chats.get(child)?.info.status === 'idle');

    expect(await operation('chat-lead', id)).toEqual([
        `operation\t${id}\tagent.start\tcancelled`,
        `agent\t${child}\tcancelled\t-\tits turn was stopped before it finished; the chat and its thread stay`
    ]);
});

test('a team is one operation over its roles, and only the one who started it may follow it', async () => {
    // Held, so the starts stay owed long enough to be read.
    daemon.worker.stop();
    const roles = [
        { title: 'One', prompt: 'a', provider: 'claude', terminal: true },
        { title: 'Two', prompt: 'b', provider: 'claude', terminal: true }
    ];
    const lines = await invokeTool(daemon, 'chat-lead', 'agent_team', { label: 'Crew', roles: JSON.stringify(roles) });
    const ids = lines.slice(1).map((row) => row.split('\t')[0]!);
    const id = `team.start:${ids.join(',')}`;

    const read = await operation('chat-lead', id);
    expect(read[0]).toBe(`operation\t${id}\tteam.start\tqueued`);
    expect(read.slice(1).map((row) => row.split('\t').slice(0, 3))).toEqual(ids.map((node) => ['agent', node, 'queued']));

    expect((await operation('term-other', id))[0]).toStartWith('refused\tnot-yours\t');
    expect((await operation('chat-lead', 'agent.start:')).at(0)).toStartWith('refused\tunknown-operation\t');
    expect((await operation('chat-lead', 'agent.start:chat-nowhere')).at(0)).toStartWith('refused\tunknown-operation\t');
});

test('a node that is no agent the caller started names no operation, even one the caller made', async () => {
    // Held, so the agent's start stays owed long enough to be read.
    daemon.worker.stop();
    const [note] = (await invokeTool(daemon, 'chat-lead', 'node_new', { kind: 'note', text: 'hi' }))[0]!.split('\t');
    const [terminal] = (await invokeTool(daemon, 'chat-lead', 'node_new', { kind: 'terminal' }))[0]!.split('\t');
    const [agent] = (await invokeTool(daemon, 'chat-lead', 'agent_start', { cli: 'claude', terminal: true, prompt: 'a' }))[0]!.split('\t');

    for (const id of [`agent.start:${note}`, `agent.start:${terminal}`, `team.start:${agent},${note}`, 'agent.start:term-other']) {
        expect((await operation('chat-lead', id))[0]).toStartWith(`refused\tunknown-operation\t`);
        expect((await cancel('chat-lead', id))[0]).toStartWith(`refused\tunknown-operation\t`);
    }
    expect((await operation('term-other', `agent.start:${agent}`))[0]).toStartWith('refused\tnot-yours\t');
    expect((await operation('chat-lead', `agent.start:${agent}`))[0]).toBe(`operation\tagent.start:${agent}\tagent.start\tqueued`);
});

test('a cancel that names a node of somebody else stops none of them', async () => {
    const [line] = await invokeTool(daemon, 'chat-lead', 'agent_start', { cli: 'claude', prompt: 'slow' });
    const child = line!.split('\t')[0]!;

    await daemon.worker.settled();
    await daemon.until(() => daemon.chats.get(child)?.info.status === 'running');

    expect((await cancel('chat-lead', `team.start:${child},term-other`))[0]).toStartWith('refused\tunknown-operation\t');
    expect(await operation('chat-lead', child)).toEqual([
        `operation\tagent.start:${child}\tagent.start\trunning`,
        `agent\t${child}\trunning\t-\tit is working`
    ]);
});

test('the parent that stops a child cancels its task, so nothing wakes it', async () => {
    const [line] = await invokeTool(daemon, 'chat-lead', 'agent_start', { cli: 'claude', task: 'Lexer', prompt: 'slow' });
    const [child, , , , , taskId] = line!.split('\t');
    const id = `agent.start:${child}`;

    await daemon.worker.settled();
    await daemon.until(() => daemon.chats.get(child!)?.info.status === 'running');

    // The id of the node is all that agent_start answered with, so it names the operation too.
    const [cancelled] = await cancel('chat-lead', child!);
    expect(cancelled).toStartWith(`operation\t${id}\tcancelled\t${child}: its turn is told to stop`);
    await daemon.until(() => daemon.chats.get(child!)?.info.status === 'idle');
    await daemon.worker.settled();

    expect(await operation('chat-lead', child!)).toEqual([
        `operation\t${id}\tagent.start\tcancelled`,
        `agent\t${child}\tcancelled\t${taskId}\tits task was cancelled`
    ]);
    expect(daemon.enqueued.filter((work) => work.kind === 'wake-parent')).toEqual([]);
});
