import { describe, expect, test } from 'bun:test';
import type { ChatInfo, ChatSubagentItem, Task } from '@ruimte/contracts';
import { chatInfoOf, subagentItem } from '../../../testing/chat-info';
import { agentTree, countAgents, everyAgent, isFinished, summaryState, waitBelow, type TreeAgent, type TreeStores } from './agent-tree';

function task(parentId: string, childId: string, createdAt: number, patch: Partial<Task> = {}): Task {
    return {
        id: `task-${childId}`,
        projectId: 'project',
        parentId,
        childId,
        title: childId,
        prompt: '',
        status: 'open',
        result: null,
        createdAt,
        settledAt: null,
        wake: 'pending',
        ...patch
    };
}

/* The row the chat's own thread has for a task. */
function row(childId: string, patch: Partial<ChatSubagentItem> = {}): ChatSubagentItem {
    return subagentItem(`task-task-${childId}`, { childId, origin: 'ruimte', ...patch });
}

function stores(tasks: readonly Task[], infos: readonly ChatInfo[] = []): TreeStores {
    return {
        tasks: { here: Object.fromEntries(tasks.map((one) => [one.id, one])) },
        chats: Object.fromEntries(infos.map((info) => [`here:${info.chatId}`, { info }])) as TreeStores['chats'],
        sessions: {},
        waitingSince: new Map()
    };
}

const DONE = { status: 'done', settledAt: 90 } as const;

const APPROVAL = {
    itemId: 'i',
    requestId: 'r',
    kind: 'approval',
    createdAt: 60,
    approval: { toolName: 'Bash', subject: 'bun run move', description: null, command: 'bun run move', canAllowAlways: false }
} as const;

type Shape = string | [string, Shape[]];

const shapeOf = (agents: readonly TreeAgent[]): Shape[] => agents.map(({ id, agents: below }) => (below.length === 0 ? id : [id, shapeOf(below)]));

describe('the agents of a chat', () => {
    test('stand below the one that started them, in the order they were started', () => {
        const tasks = [
            task('lead', 'first', 10),
            task('lead', 'second', 20),
            task('first', 'late', 40),
            task('first', 'early', 30),
            task('other', 'stranger', 5)
        ];
        const agents = agentTree('lead', [row('first'), row('second')], stores(tasks), 'here');

        expect(shapeOf(agents)).toEqual([['first', ['early', 'late']], 'second']);
        expect(countAgents(agents)).toEqual({ total: 4, done: 0, active: 4, waiting: 0 });
    });

    test('hold the ones the CLI runs itself, under the call or the chat that started them', () => {
        const child = chatInfoOf('child', {
            subagents: [
                { id: 'a', toolUseId: 'look', title: 'Look', status: 'running' },
                { id: 'b', toolUseId: 'deeper', title: 'Deeper', status: 'done', parentToolUseId: 'look' }
            ]
        });
        const items = [subagentItem('own', { toolUseId: 'own' }), subagentItem('below', { toolUseId: 'below', parentToolUseId: 'own' }), row('child')];
        const agents = agentTree('lead', items, stores([task('lead', 'child', 10)], [child]), 'here');

        expect(shapeOf(agents)).toEqual([
            ['own', ['below']],
            ['child', [['look', ['deeper']]]]
        ]);
        expect(everyAgent(agents).find(({ id }) => id === 'deeper')).toMatchObject({ openedBy: 'child', ownChat: false, state: 'done' });
    });

    test('an agent that was given a second task stands once, in its first place, as the newest task says', () => {
        const again = task('lead', 'first', 30, { id: 'task-again', title: 'Now this' });
        const items = [row('first', { status: 'done' }), row('second'), subagentItem('task-task-again', { childId: 'first', origin: 'ruimte' })];
        const agents = agentTree('lead', items, stores([task('lead', 'first', 10, DONE), task('lead', 'second', 20), again]), 'here');

        expect(agents.map(({ title, state }) => [title, state])).toEqual([
            ['Now this', 'running'],
            ['second', 'running']
        ]);
    });

    test('an agent whose task this client does not know keeps the row its chat has for it', () => {
        const child = chatInfoOf('child', { subagents: [{ id: 'x', toolUseId: 'call', title: 'Gone', status: 'failed', origin: 'ruimte', childId: 'gone' }] });
        const agents = agentTree('lead', [row('child')], stores([task('lead', 'child', 10)], [child]), 'here');

        expect(agents[0]!.agents).toMatchObject([{ id: 'gone', title: 'Gone', state: 'failed' }]);
    });

    test('two agents that gave each other a task end the walk', () => {
        const agents = agentTree('lead', [row('child')], stores([task('lead', 'child', 10), task('child', 'lead', 20)]), 'here');

        expect(shapeOf(agents)).toEqual(['child']);
    });
});

describe('how an agent stands', () => {
    test('one below that waits on a person is found from the top, with what it asks', () => {
        const waiting = chatInfoOf('deep', { status: 'needs-you', requests: [APPROVAL] });
        const agents = agentTree('lead', [row('child')], stores([task('lead', 'child', 10), task('child', 'deep', 20)], [waiting]), 'here');

        expect(countAgents(agents).waiting).toBe(1);
        expect(summaryState(agents)).toBe('waiting');
        expect(waitBelow(agents[0]!)?.wait).toMatchObject({ kind: 'approval', since: 60, ask: { detail: 'bun run move' } });
    });

    test('one whose turn is over while its agents go on is not at work itself', () => {
        const tasks = [task('lead', 'child', 10), task('child', 'deep', 20)];
        const agents = agentTree('lead', [row('child')], stores(tasks, [chatInfoOf('child')]), 'here');

        expect(agents[0]!.state).toBe('delegating');
        expect(agents[0]!.agents[0]!.state).toBe('running');
    });

    test('a paused one says when its limit lifts', () => {
        const paused = task('lead', 'child', 10, { paused: { kind: 'usage', until: 500 } });

        expect(agentTree('lead', [row('child')], stores([paused]), 'here')[0]).toMatchObject({ state: 'paused', resumesAt: 500 });
    });

    test('folds away once it and all below it settled, and never when it failed', () => {
        const tree = (own: Partial<Task>, below: Partial<Task>) =>
            agentTree('lead', [row('child')], stores([task('lead', 'child', 10, own), task('child', 'deep', 20, below)]), 'here')[0]!;

        expect(isFinished(tree(DONE, DONE))).toBe(true);
        expect(isFinished(tree({ status: 'cancelled' }, DONE))).toBe(true);
        expect(isFinished(tree(DONE, {}))).toBe(false);
        expect(isFinished(tree({ status: 'failed' }, DONE))).toBe(false);
    });
});
