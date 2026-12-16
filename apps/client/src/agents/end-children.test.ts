import { beforeEach, expect, test } from 'bun:test';
import {
    agentsEndedWith,
    askBeforeClearingChat,
    askBeforeEndingAgents,
    askBeforeStoppingSubagents,
    askBeforeStoppingTask,
    useEndingAgents
} from '@/agents/end-children';

function machine(children: Record<string, string[]>, failing = false) {
    return {
        request: async (_type: string, payload: { nodeId: string }) => {
            if (failing) {
                throw new Error('unknown request');
            }
            return { nodeIds: children[payload.nodeId] ?? [] };
        }
    };
}

beforeEach(() => {
    useEndingAgents.setState({ pending: null });
});

test('counts every agent once, and leaves out the nodes that are going anyway', async () => {
    const transport = machine({ lead: ['child-a', 'child-b', 'helper'], helper: ['child-b'] }) as never;
    expect(await agentsEndedWith(transport, ['lead', 'helper'])).toBe(2);
    expect(await agentsEndedWith(transport, ['nobody'])).toBe(0);
    // A machine from before the question counts none, and so does no machine at all.
    expect(await agentsEndedWith(machine({}, true) as never, ['lead'])).toBe(0);
    expect(await agentsEndedWith(null, ['lead'])).toBe(0);
});

test('a delete that ends nothing runs at once, and one that does waits for the answer', async () => {
    const runs: string[] = [];
    await askBeforeEndingAgents(machine({}) as never, ['plain'], 'Shell', () => runs.push('plain'));
    expect(runs).toEqual(['plain']);
    expect(useEndingAgents.getState().pending).toBeNull();

    await askBeforeEndingAgents(machine({ lead: ['a', 'b', 'c'] }) as never, ['lead'], 'Lead', () => runs.push('lead'));
    expect(runs).toEqual(['plain']);
    expect(useEndingAgents.getState().pending).toMatchObject({ what: 'Lead', agents: 3 });
});

test('stopping a task always asks, and counts the agents its node opened', async () => {
    const runs: string[] = [];
    await askBeforeStoppingTask(machine({}) as never, 'child', 'Review', () => runs.push('child'));
    expect(runs).toEqual([]);
    expect(useEndingAgents.getState().pending).toMatchObject({ what: 'Review', agents: 0, action: 'stop' });
    await askBeforeStoppingTask(machine({ child: ['grandchild'] }) as never, 'child', 'Review', () => runs.push('child'));
    expect(useEndingAgents.getState().pending).toMatchObject({ agents: 1, action: 'stop' });
    useEndingAgents.getState().pending?.run();
    expect(runs).toEqual(['child']);
});

test('stopping a turn with its sub-agents runs at once when the chat opened no agent, and asks with the count when it did', async () => {
    const runs: string[] = [];
    await askBeforeStoppingSubagents(machine({}) as never, 'chat', () => runs.push('now'));
    expect(runs).toEqual(['now']);
    expect(useEndingAgents.getState().pending).toBeNull();

    await askBeforeStoppingSubagents(machine({ chat: ['child-a', 'child-b'] }) as never, 'chat', () => runs.push('asked'));
    expect(runs).toEqual(['now']);
    expect(useEndingAgents.getState().pending).toMatchObject({ agents: 2, action: 'stop-subagents' });
    useEndingAgents.getState().pending?.run();
    expect(runs).toEqual(['now', 'asked']);
});

test('clearing a chat always asks, with and without children, and names the chat', async () => {
    const runs: string[] = [];
    await askBeforeClearingChat(machine({}) as never, 'chat', 'Review', () => runs.push('chat'));
    expect(runs).toEqual([]);
    expect(useEndingAgents.getState().pending).toMatchObject({ what: 'Review', agents: 0, action: 'clear' });

    await askBeforeClearingChat(machine({ chat: ['a', 'b'] }) as never, 'chat', 'Review', () => runs.push('chat'));
    expect(useEndingAgents.getState().pending).toMatchObject({ agents: 2, action: 'clear' });
});
