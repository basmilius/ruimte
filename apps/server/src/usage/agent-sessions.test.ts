import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { ManualClock } from '@adecore/agents/testing';
import type { AgentUsageResult, ProjectContent } from '@ruimte/contracts';
import { leadAndShellProject, leadWorking } from '../chat/lead-chat-test-helpers.ts';
import type { ProjectStore } from '../projects/project-store.ts';
import { bootTestDaemon, invokeTool, releasedProject, stopAll, type TestDaemon } from '../testing/test-daemon.ts';

let root: string;
let home: string;
let folder: string;
let store: ProjectStore;
let projectId: string;
let running: TestDaemon[];

beforeEach(async () => {
    ({ root, home, folder, store, projectId } = await releasedProject('ruimte-agent-sessions-', leadAndShellProject()));
    running = [];
});

afterEach(() => stopAll(running, store, root));

async function boot(): Promise<TestDaemon> {
    const daemon = await bootTestDaemon({ home, store, clock: new ManualClock() });
    running.push(daemon);
    // Every session the machine asks about used ten tokens.
    spyOn(daemon.bundles.usage.usage, 'sessions').mockImplementation(async (sessions) =>
        sessions.map((session) => ({
            ...session,
            totals: { calls: 1, input: 10, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, output: 0, reasoning: 0 },
            costUsd: 0.5,
            partial: false,
            models: []
        }))
    );

    return daemon;
}

async function used(daemon: TestDaemon): Promise<AgentUsageResult['agents']> {
    const answer = await daemon.request('agent.usage', { nodeId: 'chat-lead' });
    expect(answer).toMatchObject({ ok: true });

    return (answer as { result: AgentUsageResult }).result.agents;
}

function without(id: string) {
    return (current: ProjectContent) => ({
        content: {
            ...current,
            views: current.views.map((view) => (view.kind === 'canvas' ? { ...view, nodes: view.nodes.filter((node) => node.id !== id) } : view))
        },
        result: null
    });
}

test('a machine still knows what an agent used once its chat is gone, and forgets it with the chat that opened it', async () => {
    const daemon = await boot();
    const kept = daemon.bundles.usage.agentSessions;
    await leadWorking(daemon, folder);
    const [line] = await invokeTool(daemon, 'chat-lead', 'agent_start', { cli: 'claude', task: 'Slow', prompt: 'slow' });
    const child = line!.split('\t')[0]!;
    await daemon.worker.settled();
    await daemon.until(() => daemon.chats.get(child)?.info.agentSessionId != null);

    expect((await used(daemon)).map(({ nodeId, spent }) => [nodeId, spent?.tokens])).toEqual([
        ['chat-lead', 10],
        [child, 10]
    ]);

    await store.mutate(projectId, without(child));
    expect(await daemon.request('chat.kill', { chatId: child })).toMatchObject({ ok: true });
    await daemon.worker.settled();
    expect(await daemon.chats.readChatInfo(child)).toBeNull();
    expect((await used(daemon)).at(-1)).toMatchObject({ nodeId: child, openedBy: 'chat-lead', title: 'Slow', spent: { tokens: 10 } });

    await store.mutate(projectId, without('chat-lead'));
    await daemon.worker.settled();
    // The change told the stores already; telling them once more is what can be waited for.
    await daemon.bundles.stores.lifecycle.places(projectId, new Set(['term-lead']));
    expect(kept.all()).toEqual([]);
});
