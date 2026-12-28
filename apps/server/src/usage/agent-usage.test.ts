import { describe, expect, test } from 'bun:test';
import type { SessionUsage, UsageSession } from '@adecore/agents/usage';
import { EMPTY_TOTALS, type ChatInfo, type Task } from '@ruimte/contracts';
import type { AgentSessions } from './agent-sessions.ts';
import { agentUsage, type AgentUsageDeps } from './agent-usage.ts';

const NOW = 9000;

function used(provider: 'claude' | 'codex', sessionId: string, tokens: number, costUsd: number | null, partial = false): SessionUsage {
    const totals = { ...EMPTY_TOTALS, calls: 1, input: tokens };
    const model = `${provider}-model`;

    return { provider, sessionId, totals, costUsd, partial, models: [{ model, totals, costUsd }] };
}

function given(parentId: string, childId: string, createdAt: number, extra: Partial<Task> = {}): Task {
    return { projectId: 'project', parentId, childId, id: `task-${childId}`, title: `Task of ${childId}`, prompt: '', createdAt, ...extra } as Task;
}

function kept(nodeId: string, extra: Partial<AgentSessions> = {}): AgentSessions {
    return { nodeId, title: `Kept ${nodeId}`, sessions: [], createdAt: 1, ...extra };
}

/* `lead` is a chat a person started; the rest is what a test says of the agents under it. */
function machine({
    chats = {},
    openers = {},
    tasks = [],
    records = [],
    usages = []
}: {
    chats?: Record<string, { provider: ChatInfo['provider']; session: string | null; forkOf?: string }>;
    openers?: Record<string, string>;
    tasks?: Task[];
    records?: AgentSessions[];
    usages?: SessionUsage[];
}): AgentUsageDeps & { asked: UsageSession[][] } {
    const asked: UsageSession[][] = [];

    return {
        asked,
        usage: {
            sessions: async (sessions) => {
                asked.push([...sessions]);

                return sessions.flatMap(({ provider, sessionId }) => usages.filter((usage) => usage.provider === provider && usage.sessionId === sessionId));
            }
        },
        kept: { get: (nodeId) => records.find((record) => record.nodeId === nodeId), all: () => records },
        tasks: { all: () => tasks },
        lineage: { startedBy: (nodeId) => openers[nodeId] ?? null, descendants: () => [] },
        chat: async (nodeId) => {
            const chat = chats[nodeId];

            return chat === undefined
                ? null
                : {
                      provider: chat.provider,
                      agentSessionId: chat.session,
                      createdAt: 1,
                      ...(chat.forkOf === undefined ? {} : { forkOf: { chatId: chat.forkOf, turnId: 'turn', at: 1 } })
                  };
        },
        terminal: () => null,
        titleOf: (nodeId) => (chats[nodeId] === undefined ? null : `Title of ${nodeId}`),
        now: () => NOW
    };
}

const LEAD = { provider: 'claude', session: 's-lead' } as const;

describe('what a chat and its agents used', () => {
    test('lists the chat and the agents under it in the order they were started, each with its own session, in one read', async () => {
        const deps = machine({
            chats: {
                lead: LEAD,
                second: { provider: 'claude', session: 's-2' },
                first: { provider: 'codex', session: 's-1' },
                deep: { provider: 'codex', session: 's-3' }
            },
            openers: { first: 'lead', second: 'lead', deep: 'first' },
            tasks: [given('lead', 'first', 10), given('lead', 'second', 20), given('first', 'deep', 30)],
            usages: [used('claude', 's-lead', 100, 1), used('codex', 's-1', 200, 2), used('claude', 's-2', 300, 3), used('codex', 's-3', 400, 4)]
        });
        const { at, agents } = await agentUsage(deps, 'lead');

        expect(at).toBe(NOW);
        expect(agents.map(({ nodeId, openedBy, spent }) => [nodeId, openedBy, spent?.tokens, spent?.costUsd])).toEqual([
            ['lead', null, 100, 1],
            ['first', 'lead', 200, 2],
            ['deep', 'first', 400, 4],
            ['second', 'lead', 300, 3]
        ]);
        expect(agents.map(({ title }) => title)).toEqual(['Title of lead', 'Task of first', 'Task of deep', 'Task of second']);
        expect(deps.asked).toHaveLength(1);
    });

    test('an agent whose chat was cleaned up keeps what it used, and so do the agents under it', async () => {
        const { agents } = await agentUsage(
            machine({
                chats: { lead: LEAD },
                tasks: [given('lead', 'gone', 10)],
                records: [
                    kept('gone', { openedBy: 'lead', sessions: [{ provider: 'codex', sessionId: 's-gone' }] }),
                    kept('below', { openedBy: 'gone', sessions: [{ provider: 'codex', sessionId: 's-below' }] })
                ],
                usages: [used('codex', 's-gone', 50, 0.5), used('codex', 's-below', 60, 0.6)]
            }),
            'lead'
        );

        expect(agents.map(({ nodeId, title, spent }) => [nodeId, title, spent?.costUsd ?? null])).toEqual([
            ['lead', 'Title of lead', null],
            ['gone', 'Task of gone', 0.5],
            ['below', 'Kept below', 0.6]
        ]);
    });

    test('a cleared chat counts every session it went on in, and one session on two rows counts once', async () => {
        const { agents } = await agentUsage(
            machine({
                chats: { lead: LEAD, child: LEAD },
                openers: { child: 'lead' },
                tasks: [given('lead', 'child', 10)],
                records: [
                    kept('lead', {
                        sessions: [
                            { provider: 'claude', sessionId: 's-old' },
                            { provider: 'claude', sessionId: 's-lead' }
                        ]
                    })
                ],
                usages: [used('claude', 's-old', 5, 0.25), used('claude', 's-lead', 10, 0.5)]
            }),
            'lead'
        );

        expect(agents.map(({ spent }) => spent?.costUsd ?? null)).toEqual([0.75, null]);
    });

    test('an agent on another machine is unknown and never asked about, and so is one nothing was counted for', async () => {
        const deps = machine({
            chats: { lead: LEAD, idle: { provider: 'codex', session: null } },
            openers: { far: 'lead', idle: 'lead' },
            tasks: [given('lead', 'far', 10, { machine: 'studio' }), given('lead', 'idle', 20)],
            records: [kept('far', { sessions: [{ provider: 'claude', sessionId: 's-far' }] })],
            usages: [used('claude', 's-lead', 10, 1), used('claude', 's-far', 10, 1)]
        });
        const { agents } = await agentUsage(deps, 'lead');

        expect(agents.map(({ nodeId, spent }) => [nodeId, spent === null])).toEqual([
            ['lead', false],
            ['far', true],
            ['idle', true]
        ]);
        expect(deps.asked).toEqual([[{ provider: 'claude', sessionId: 's-lead' }]]);
    });

    test('says when a price is unknown and when a cost is only a lower bound', async () => {
        const { agents } = await agentUsage(
            machine({
                chats: { lead: LEAD, child: { provider: 'codex', session: 's-1' } },
                openers: { child: 'lead' },
                tasks: [given('lead', 'child', 10)],
                records: [kept('lead', { sessions: [{ provider: 'claude', sessionId: 's-old' }] })],
                usages: [used('claude', 's-old', 10, null), used('claude', 's-lead', 10, 1), used('codex', 's-1', 70, null)]
            }),
            'lead'
        );

        expect(agents.map(({ spent }) => [spent?.tokens, spent?.costUsd, spent?.partial])).toEqual([
            [20, 1, true],
            [70, null, false]
        ]);
    });

    test('a Claude fork and its original share messages nobody can divide, a Codex fork counts only its own', async () => {
        const forked = async (provider: 'claude' | 'codex') =>
            (
                await agentUsage(
                    machine({
                        chats: {
                            lead: { provider, session: 's-lead' },
                            fork: { provider, session: 's-fork', forkOf: 'lead' },
                            plain: { provider, session: 's-plain' }
                        },
                        openers: { fork: 'lead', plain: 'lead' },
                        tasks: [given('lead', 'fork', 10), given('lead', 'plain', 20)],
                        usages: [used(provider, 's-lead', 10, 1), used(provider, 's-fork', 10, 1), used(provider, 's-plain', 10, 1)]
                    }),
                    'lead'
                )
            ).agents.map(({ spent }) => spent?.shared === true);

        expect(await forked('claude')).toEqual([true, true, false]);
        expect(await forked('codex')).toEqual([false, false, false]);
    });

    test('a chat a person started is no agent of the chat that gave it a task', async () => {
        const { agents } = await agentUsage(
            machine({ chats: { lead: LEAD, other: { provider: 'claude', session: 's-2' } }, tasks: [given('lead', 'other', 10)] }),
            'lead'
        );

        expect(agents.map(({ nodeId }) => nodeId)).toEqual(['lead']);
    });
});
