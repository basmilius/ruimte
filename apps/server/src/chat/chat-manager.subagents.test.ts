import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { appendFile, cp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FakeWatch } from '@adecore/agents/testing';
import type { ChatInfo, ChatItem, ChatSubagentItem } from '@ruimte/contracts';
import { makeChatFixture, retire, FIXTURE } from './chat-manager.fixture.test.ts';
import { ChatManager } from './chat-manager.ts';

const SESSION = '5f1c2a9e-0b7d-4c1e-9a53-3e2f8d6b7a10';

function subagentRow(toolUseId: string, overrides: Partial<ChatSubagentItem> = {}): ChatSubagentItem {
    return {
        id: `1:${toolUseId}`,
        kind: 'subagent',
        createdAt: 1,
        turnId: null,
        toolUseId,
        description: 'Review the branch',
        subagentType: 'general-purpose',
        prompt: null,
        background: true,
        status: 'running',
        startedAt: 1,
        finishedAt: null,
        summary: null,
        result: null,
        usage: null,
        lastTool: null,
        itemsTruncated: false,
        ...overrides
    };
}

type ChatFixture = Awaited<ReturnType<typeof makeChatFixture>>;
let home: ChatFixture['home'];
let store: ChatFixture['store'];
let claude: ChatFixture['claude'];
let manager: ChatFixture['manager'];
let recorder: ChatFixture['recorder'];
let remake: ChatFixture['remake'];
let open: ChatFixture['open'];
let subagentWork: ChatFixture['subagentWork'];
beforeEach(async () => {
    ({ home, store, claude, manager, recorder, open, remake, subagentWork } = await makeChatFixture());
});
afterEach(async () => {
    await retire(manager);
    await rm(home, { recursive: true, force: true });
});

test("a background agent's approval outlives the turn, and a person allowing it later lets the agent finish", async () => {
    await open(manager, 'chat-ask');
    await manager.core.send('chat-ask', 'background approval: ls');
    await recorder.until(() => recorder.ofKind('turn')[0]?.state === 'done');

    expect(recorder.items.get('approval-req-bg')).toMatchObject({ decision: 'pending', toolName: 'Bash', toolUseId: 'toolu_bgask_bash' });
    expect(recorder.info).toMatchObject({ status: 'needs-you', activeTurnId: null });

    manager.core.approve('chat-ask', 'req-bg', 'allow');
    expect(recorder.items.get('approval-req-bg')).toMatchObject({ decision: 'allow' });
    await recorder.until(() => recorder.ofKind('turn')[1]?.state === 'done' && recorder.idle);
    expect(recorder.ofKind('turn')[1]).toMatchObject({ origin: 'agent' });
    expect(recorder.ofKind('subagent')[0]).toMatchObject({ toolUseId: 'toolu_bgask', status: 'done' });
    expect(subagentWork().find((item) => item.kind === 'tool')).toMatchObject({ output: 'ran: ls', state: 'done' });
});

test("stopping the turn cancels a background agent's approval and turns it down for the CLI", async () => {
    await open(manager, 'chat-stop-ask');
    await manager.core.send('chat-stop-ask', 'background approval: ls\nslow');
    await recorder.until(() => recorder.items.get('approval-req-bg') !== undefined);
    expect(recorder.info?.status).toBe('needs-you');

    manager.core.cancel('chat-stop-ask');
    await recorder.until(() => recorder.ofKind('turn')[0]?.state === 'aborted');
    expect(recorder.items.get('approval-req-bg')).toMatchObject({ decision: 'cancelled' });
    // The agent heard no, so it finishes instead of waiting on an answer nobody can give any more.
    await recorder.until(() => recorder.ofKind('turn')[1]?.state === 'done' && recorder.idle);
    expect(subagentWork().find((item) => item.kind === 'tool')).toMatchObject({ output: 'The user stopped the turn', state: 'error' });
});

describe('a background subagent whose CLI is gone', () => {
    const CALL = 'toolu_01ChildAgentCall';

    const runningRow = (toolUseId: string): ChatSubagentItem =>
        subagentRow(toolUseId, { turnId: 'turn-1', description: 'Count the headings', summary: 'Running grep', lastTool: 'Bash' });

    const storedInfo = (chatId: string, provider: ChatInfo['provider']): ChatInfo => ({
        chatId,
        provider,
        cwd: '/work/demo',
        agentSessionId: SESSION,
        model: null,
        selection: { model: 'claude-opus-5', options: {} },
        runtimeMode: 'full-access',
        status: 'idle',
        running: false,
        activeTurnId: null,
        slashCommands: [],
        usage: { contextTokens: 0, contextWindow: 200_000, costUsd: 0, turns: 1 },
        createdAt: 1
    });

    const rowOf = (target: ChatManager, chatId: string, toolUseId: string): ChatItem | undefined =>
        target.core.get(chatId)?.thread.find('subagent', (item) => item.toolUseId === toolUseId);

    let projects: string;

    beforeEach(async () => {
        projects = join(home, 'claude-projects');
        await cp(FIXTURE, projects, { recursive: true });
    });

    test('settles as done on load when its transcript shows the end, which the next load keeps', async () => {
        await store.write('chat-stale', storedInfo('chat-stale', 'claude'), [runningRow(CALL)]);
        manager = await remake(manager, { subagents: { claudeProjectsDir: projects, seams: new FakeWatch() } });

        await manager.core.create({ chatId: 'chat-stale' });
        expect(rowOf(manager, 'chat-stale', CALL)).toMatchObject({
            status: 'done',
            finishedAt: Date.parse('2026-09-16T08:58:39.000Z'),
            result: 'There are 42 headings.'
        });
        await manager.core.shutdown();
        expect((await store.read('chat-stale'))?.items.find((item) => item.kind === 'subagent')).toMatchObject({ status: 'done' });
    });

    test('marks an unfinished transcript lost on load and recovers a later recorded end on read', async () => {
        const transcript = join(projects, '-work-demo', SESSION, 'subagents', 'agent-a9b8c7d6e5f4a3b21.jsonl');
        const finished = await readFile(transcript, 'utf8');
        const lines = finished.trimEnd().split('\n');
        const toolCall = JSON.stringify({
            isSidechain: true,
            type: 'assistant',
            timestamp: '2026-09-16T08:58:31.000Z',
            message: { id: 'msg_more', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_more', name: 'Bash', input: {} }], stop_reason: 'tool_use' }
        });
        await writeFile(transcript, `${[...lines, toolCall].join('\n')}\n`);
        await store.write('chat-working', storedInfo('chat-working', 'claude'), [runningRow(CALL)]);
        manager = await remake(manager, { subagents: { claudeProjectsDir: projects, seams: new FakeWatch() } });

        await manager.core.create({ chatId: 'chat-working' });
        expect(rowOf(manager, 'chat-working', CALL)).toMatchObject({ status: 'failed', finishedAt: expect.any(Number) });

        const answer = JSON.stringify({
            isSidechain: true,
            type: 'assistant',
            timestamp: '2026-09-16T08:59:00.000Z',
            message: { id: 'msg_last', role: 'assistant', content: [{ type: 'text', text: 'Still 42.' }], stop_reason: 'end_turn' }
        });
        await appendFile(transcript, `${answer}\n`);
        await manager.core.subagent('c1', { chatId: 'chat-working', toolUseId: CALL });
        expect(rowOf(manager, 'chat-working', CALL)).toMatchObject({ status: 'done', finishedAt: Date.parse('2026-09-16T08:59:00.000Z'), result: 'Still 42.' });
    });

    test('a Codex agent was running inside the app-server that went down, so a load settles it as failed', async () => {
        await store.write('chat-codex', storedInfo('chat-codex', 'codex'), [{ ...runningRow('collab_1'), native: { threadId: 'child-1' } }]);
        manager = await remake(manager, { subagents: { claudeProjectsDir: projects, seams: new FakeWatch() } });

        await manager.core.create({ chatId: 'chat-codex' });
        expect(rowOf(manager, 'chat-codex', 'collab_1')).toMatchObject({ status: 'failed', finishedAt: expect.any(Number) });
    });

    test.each(['end_turn', 'tool_use', null] as const)('a CLI that exits before its notification settles a transcript ending in %s', async (stopReason) => {
        const subagents = join(projects, '-work-demo', SESSION, 'subagents');
        await writeFile(join(subagents, 'agent-afake.meta.json'), JSON.stringify({ agentType: 'general-purpose', toolUseId: 'toolu_agent' }));
        await writeFile(join(subagents, 'agent-abarrier.meta.json'), JSON.stringify({ agentType: 'general-purpose', toolUseId: 'toolu_barrier' }));
        await writeFile(
            join(subagents, 'agent-abarrier.jsonl'),
            `${JSON.stringify({ type: 'assistant', timestamp: '2026-09-16T09:00:01.000Z', message: { id: 'barrier', role: 'assistant', content: [{ type: 'text', text: 'Finished reading.' }], stop_reason: 'end_turn' } })}\n`
        );
        if (stopReason !== null) {
            await writeFile(
                join(subagents, 'agent-afake.jsonl'),
                `${JSON.stringify({ type: 'assistant', timestamp: '2026-09-16T09:00:00.000Z', message: { id: 'm', role: 'assistant', content: [{ type: 'text', text: 'All written.' }], stop_reason: stopReason } })}\n`
            );
        }
        manager = await remake(manager, { subagents: { claudeProjectsDir: projects, seams: new FakeWatch() } });
        await open(manager, 'chat-exit', { cwd: '/work/demo', resume: SESSION });
        await manager.core.send('chat-exit', 'background: report written');
        await recorder.untilIdle();
        expect(rowOf(manager, 'chat-exit', 'toolu_agent')).toMatchObject({ status: 'running' });
        manager.core.get('chat-exit')!.thread.upsert(runningRow('toolu_barrier'));

        // The CLI goes before the work it put off ever runs, so no notification comes.
        void manager.core.send('chat-exit', 'crash').catch(() => undefined);
        await claude.started[0]!.exited;
        // The completed sibling is published after all transcript lookups, including an unfinished or missing one.
        await recorder.until(() => recorder.ofKind('subagent').some((row) => row.toolUseId === 'toolu_barrier' && row.status === 'done'));
        expect(rowOf(manager, 'chat-exit', 'toolu_agent')).toMatchObject(
            stopReason === 'end_turn'
                ? { status: 'done', result: 'All written.', finishedAt: Date.parse('2026-09-16T09:00:00.000Z') }
                : { status: 'failed', finishedAt: expect.any(Number) }
        );
    });
});
