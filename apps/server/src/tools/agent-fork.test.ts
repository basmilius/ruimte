import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { rm } from 'node:fs/promises';
import { ChatStore } from '@adecore/agents/chat';
import { ManualClock } from '@adecore/agents/testing';
import { MAX_OPENED_PER_CALLER } from '@ruimte/actions';
import type { ProjectCanvasView, RuntimeMode } from '@ruimte/contracts';
import { MAX_AGENT_DEPTH } from '../agent-calls/depth.ts';
import { sayAndSettle, writeTranscript } from '../chat/lead-chat-test-helpers.ts';
import type { ProjectStore } from '../projects/project-store.ts';
import { canvasContent, chatNode } from '../testing/canvas-content.ts';
import { bootTestDaemon, invokeTool, releasedProject, turnsOf, type TestDaemon } from '../testing/test-daemon.ts';

const CONTENT = canvasContent([chatNode('chat-lead', 'Lead', 0), chatNode('chat-kid', 'Lexer', 600), chatNode('chat-other', 'Parser', 1200)]);

describe('fork', () => {
    let root: string;
    let home: string;
    let folder: string;
    let store: ProjectStore;
    let projectId: string;
    let daemon: TestDaemon;

    beforeEach(async () => {
        ({ root, home, folder, store, projectId } = await releasedProject('ruimte-fork-tool-', CONTENT));
        daemon = await bootTestDaemon({ home, store, clock: new ManualClock() });
    });

    afterEach(async () => {
        await daemon.stop();
        store.closeAll();
        await rm(root, { recursive: true, force: true });
    });

    /* A chat with one finished turn, and the transcript Claude Code would have written for it. */
    const chatWithTurn = async (chatId: string, runtimeMode: RuntimeMode): Promise<void> => {
        await daemon.chats.create({ chatId, provider: 'claude', cwd: folder, runtimeMode });
        await sayAndSettle(daemon, chatId, 'alpha');
        await writeTranscript(daemon, folder, turnsOf(daemon, chatId), { chatId });
    };

    /* The lead a person opened, in a narrower mode than the child it opened earlier runs in. */
    const leadWithChild = async (leadDepth = 0): Promise<void> => {
        if (leadDepth > 0) {
            await daemon.lineage.put({ projectId, nodeId: 'chat-lead', openedBy: 'chat-boss', depth: leadDepth, agent: true });
        }
        await daemon.lineage.put({ projectId, nodeId: 'chat-kid', openedBy: 'chat-lead', depth: leadDepth + 1, agent: true, ceiling: 'full-access' });
        await chatWithTurn('chat-lead', 'supervised');
        await chatWithTurn('chat-kid', 'full-access');
    };

    test('an agent forks a chat it opened into a child of its own beside the original, which takes a task from it', async () => {
        await leadWithChild();

        const lines = await invokeTool(daemon, 'chat-lead', 'agent_fork', { id: 'chat-kid', title: 'Lexer B' });
        const [, forkId, viewId, branch] = lines[0]!.split('\t');
        expect([lines[0]!.split('\t')[0], viewId, branch]).toEqual(['fork', 'main', '-']);
        expect(lines[1]).toBe(`next\tGive it work with task_new with id ${forkId} and a prompt; its result wakes you once it settled`);

        expect(daemon.lineage.startedBy(forkId!)).toBe('chat-lead');
        expect(daemon.lineage.madeBy(forkId!)).toBe('chat-lead');
        expect(daemon.lineage.depthOf(forkId!)).toBe(1);
        expect(daemon.lineage.forkedFrom(forkId!)).toBeNull();
        // No wider than the forking agent, whatever mode the original ran in.
        expect(daemon.lineage.ceilingOf(forkId!)).toBe('supervised');
        const record = (await new ChatStore(home).read(forkId!))!;
        expect(record.info.forkOf?.chatId).toBe('chat-kid');
        expect(record.info.runtimeMode).toBe('supervised');

        const canvas = (await store.read(projectId)).views[0] as ProjectCanvasView;
        expect(canvas.nodes.find((node) => node.id === forkId)).toMatchObject({ kind: 'chat', title: 'Lexer B' });
        expect(canvas.edges).toEqual([expect.objectContaining({ from: 'chat-kid', to: forkId })]);

        const [given] = await invokeTool(daemon, 'chat-lead', 'task_new', { id: forkId!, prompt: 'go on' });
        expect(given).toStartWith(`task\t`);
        expect(given!.split('\t')[2]).toBe(forkId!);
    });

    test('the fork of a hidden agent is a hidden agent of the one that forked it', async () => {
        await store.hiddenAgents.put({ projectId, openedBy: 'chat-lead', node: { ...chatNode('chat-hid', 'Scout', 0), kind: 'chat' } });
        await daemon.lineage.put({ projectId, nodeId: 'chat-hid', openedBy: 'chat-lead', depth: 1, agent: true, ceiling: 'supervised' });
        await chatWithTurn('chat-lead', 'supervised');
        await chatWithTurn('chat-hid', 'supervised');

        const [line] = await invokeTool(daemon, 'chat-lead', 'agent_fork', { id: 'chat-hid' });
        const [, forkId, viewId] = line!.split('\t');

        expect(viewId).toBe(forkId!);
        expect(store.hiddenAgents.get(forkId!)).toMatchObject({ projectId, openedBy: 'chat-lead', node: { kind: 'chat', title: 'Scout (fork)' } });
        expect(daemon.lineage.startedBy(forkId!)).toBe('chat-lead');
        expect(((await store.read(projectId)).views[0] as ProjectCanvasView).nodes).toHaveLength(3);
        // A hidden agent is no view, and the fork's agent would look for one under that id.
        expect((await new ChatStore(home).read(forkId!))!.preambles).toEqual([expect.stringContaining('forked from agent chat-hid ("Scout")')]);
    });

    test('a chat the agent did not open is refused, its own chat and its opener included', async () => {
        await leadWithChild();
        await chatWithTurn('chat-other', 'supervised');

        expect((await invokeTool(daemon, 'chat-lead', 'agent_fork', { id: 'chat-other' }))[0]).toBe(
            'refused\tnot-yours\tchat-other is not a node you opened; you only fork a chat you opened yourself'
        );
        expect((await invokeTool(daemon, 'chat-kid', 'agent_fork', { id: 'chat-lead' }))[0]).toStartWith('refused\tnot-yours\t');
        expect((await invokeTool(daemon, 'chat-lead', 'agent_fork', { id: 'chat-lead' }))[0]).toStartWith('refused\tself-fork\t');
        expect(((await store.read(projectId)).views[0] as ProjectCanvasView).nodes.map((node) => node.id)).toEqual(['chat-lead', 'chat-kid', 'chat-other']);
    });

    test('the fork lands one deeper than the forking agent, and is refused past the depth limit', async () => {
        await leadWithChild(MAX_AGENT_DEPTH);

        const [refused] = await invokeTool(daemon, 'chat-lead', 'agent_fork', { id: 'chat-kid' });
        expect(refused).toBe(
            `refused\ttoo-deep\tYou sit at depth ${MAX_AGENT_DEPTH} and agent_start would open agents at depth ${MAX_AGENT_DEPTH + 1}; agent_start opens up to depth ${MAX_AGENT_DEPTH}`
        );
        expect(((await store.read(projectId)).views[0] as ProjectCanvasView).nodes).toHaveLength(3);
    });

    test('the fork counts against the agents one caller may have open', async () => {
        await leadWithChild();
        for (let i = 1; i < MAX_OPENED_PER_CALLER; i++) {
            await daemon.lineage.put({ projectId, nodeId: `chat-held-${i}`, openedBy: 'chat-lead', depth: 1, agent: true });
        }

        const [refused] = await invokeTool(daemon, 'chat-lead', 'agent_fork', { id: 'chat-kid' });
        expect(refused).toStartWith(`refused\ttoo-many-agents\tYou have ${MAX_OPENED_PER_CALLER} agents open and this would open 1 more`);
    });
});
