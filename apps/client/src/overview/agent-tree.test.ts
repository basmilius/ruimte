import { describe, expect, test } from 'bun:test';
import type { AgentSpent, AgentUsageResult, Task } from '@ruimte/contracts';
import type { TasksById } from '@/state/tasks';
import { agentTree, treeTotal } from './agent-tree';

function tasks(...given: [parentId: string, childId: string, createdAt: number][]): TasksById {
    return Object.fromEntries(given.map(([parentId, childId, createdAt]) => [childId, { id: childId, parentId, childId, createdAt, title: childId } as Task]));
}

function spent(costUsd: number | null, extra: Partial<AgentSpent> = {}): AgentSpent {
    return { tokens: 100, costUsd, partial: false, models: ['model'], ...extra };
}

function answer(at: number, ...agents: [nodeId: string, openedBy: string | null, spent: AgentSpent | null][]): AgentUsageResult {
    return { at, agents: agents.map(([nodeId, openedBy, used]) => ({ nodeId, openedBy, title: '', startedAt: null, spent: used })) };
}

const rows = (agents: ReturnType<typeof agentTree>): [string, number][] => agents.map(({ id, depth }) => [id, depth]);

describe('the agents under a chat', () => {
    test('stand below the one that opened them, in the order they were started, before the machine answered', () => {
        const agents = agentTree('lead', tasks(['lead', 'second', 20], ['lead', 'first', 10], ['first', 'deep', 30], ['other', 'stranger', 5]), null);

        expect(rows(agents)).toEqual([
            ['lead', 0],
            ['first', 1],
            ['deep', 2],
            ['second', 1]
        ]);
        expect(treeTotal(agents)).toBeNull();
    });

    test('are the ones the machine names, and one started after its answer joins without a cost', () => {
        const usage = answer(100, ['lead', null, spent(1)], ['kept', 'lead', spent(2)], ['below', 'kept', spent(3)]);
        // `chat` was given a task and opened by a person, which the machine knows and a task does not say.
        const agents = agentTree('lead', tasks(['lead', 'kept', 10], ['lead', 'chat', 20], ['kept', 'new', 200]), usage);

        expect(agents.map(({ id, depth, spent: used }) => [id, depth, used?.costUsd])).toEqual([
            ['lead', 0, 1],
            ['kept', 1, 2],
            ['below', 2, 3],
            ['new', 2, undefined]
        ]);
    });

    test('two agents that gave each other a task end the walk', () => {
        expect(rows(agentTree('lead', tasks(['lead', 'child', 10], ['child', 'lead', 20]), null))).toEqual([
            ['lead', 0],
            ['child', 1]
        ]);
    });
});

describe('the total of a tree', () => {
    const total = (...used: (AgentSpent | null)[]) =>
        treeTotal(
            agentTree(
                'lead',
                undefined,
                answer(1, ['lead', null, used[0]!], ...used.slice(1).map((one, i): [string, string, AgentSpent | null] => [`a${i}`, 'lead', one]))
            )
        );

    test('is exact only when everything in it has a price', () => {
        expect(total(spent(1), spent(2))).toEqual({ tokens: 200, costUsd: 3, partial: false, unpriced: 0, unknown: 0, shared: false });
        expect(total(spent(1), spent(null))).toMatchObject({ costUsd: 1, partial: true, unpriced: 1, unknown: 0 });
        expect(total(spent(1), null)).toMatchObject({ costUsd: 1, partial: true, unpriced: 0, unknown: 1 });
        expect(total(spent(1), spent(2, { partial: true }))).toMatchObject({ costUsd: 3, partial: true });
    });

    test('has tokens and no cost when nothing has a price', () => {
        expect(total(spent(null), spent(null))).toMatchObject({ tokens: 200, costUsd: null, unpriced: 2 });
    });
});
