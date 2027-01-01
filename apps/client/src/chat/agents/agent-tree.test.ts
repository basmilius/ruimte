import { describe, expect, test } from 'bun:test';
import type { ChatInfo, ChatSubagentItem, Task } from '@ruimte/contracts';
import { chatInfoOf, subagentItem } from '../../../testing/chat-info';
import { agentTree, countAgents, everyAgent, isFinished, summaryState, troubleBelow, type TreeAgent, type TreeStores } from './agent-tree';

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
        endpoints: [],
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

function shapeOf(agents: readonly TreeAgent[]): Shape[] {
    return agents.map(({ id, agents: below }) => (below.length === 0 ? id : [id, shapeOf(below)]));
}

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

    test('an agent below another that got a second task goes by the row of that task', () => {
        const first = task('child', 'deep', 20, { id: 'task-one', ...DONE });
        const second = task('child', 'deep', 30, { id: 'task-two' });
        const settled = { id: 'task-task-one', toolUseId: 'spawn-one', title: 'One', status: 'done', origin: 'ruimte', childId: 'deep' } as const;
        const below = (subagents: ChatInfo['subagents']) =>
            agentTree('lead', [row('child')], stores([task('lead', 'child', 10), first, second], [chatInfoOf('child', { subagents })]), 'here')[0]!.agents;

        expect(below([settled])).toMatchObject([{ state: 'running', call: { toolUseId: 'task-task-two' } }]);
        expect(below([settled, { ...settled, id: 'task-task-two', toolUseId: 'spawn-two', status: 'running' }])).toMatchObject([
            { state: 'running', call: { toolUseId: 'spawn-two' } }
        ]);
    });

    test('an agent on a second task leaves out what it started for the first', () => {
        const tasks = [
            task('lead', 'child', 10, DONE),
            task('child', 'old', 20, DONE),
            task('child', 'going', 21),
            task('lead', 'child', 100, { id: 'task-again' }),
            task('child', 'new', 110, DONE)
        ];
        const again = subagentItem('task-task-again', { childId: 'child', origin: 'ruimte' });

        expect(shapeOf(agentTree('lead', [again], stores(tasks), 'here'))).toEqual([['child', ['going', 'new']]]);
    });

    test('a task handed on to a new child shows that child alone, whatever the rows still say', () => {
        const old = { id: 'task-task-deep', toolUseId: 'spawn', title: 'Deep', status: 'running', origin: 'ruimte', childId: 'before' } as const;
        const tasks = [task('lead', 'child', 10), task('child', 'after', 20, { id: 'task-deep' })];
        const below = agentTree('lead', [row('child')], stores(tasks, [chatInfoOf('child', { subagents: [old] })]), 'here');

        expect(shapeOf(below)).toEqual([['child', ['after']]]);
        expect(below[0]!.agents[0]!.call?.toolUseId).toBe('spawn');

        const moved = task('lead', 'after', 10, { id: 'task-child' });

        expect(agentTree('lead', [row('child')], stores([moved]), 'here')).toMatchObject([{ id: 'after', call: { childId: 'child' } }]);
        // A fork of the lead keeps the row as it was, and has no stop for it.
        expect(agentTree('fork', [row('child')], stores([moved]), 'here')).toMatchObject([{ id: 'after', call: null }]);
    });

    test('stands only under the fork that took it over once the chat went on there', () => {
        const left = row('child', { status: 'failed', stopped: true, finishedAt: 20 });
        const handed = task('fork', 'child', 1);

        expect(agentTree('lead', [left], stores([handed]), 'here')).toEqual([]);
        expect(agentTree('lead', [left], stores([{ ...handed, status: 'done', settledAt: 30 }]), 'here')).toEqual([]);
        expect(agentTree('fork', [row('child')], stores([handed]), 'here')).toMatchObject([{ id: 'child' }]);
        // A row an ordinary fork copied of an agent that was stopped stays.
        expect(agentTree('copy', [left], stores([task('lead', 'child', 1, { status: 'cancelled', settledAt: 20 })]), 'here')).toMatchObject([{ id: 'child' }]);
    });

    test('a settled agent that runs again on a task this client does not know yet reads as running', () => {
        const again = { id: 'task-task-new', toolUseId: 'spawn-new', title: 'Again', status: 'running', origin: 'ruimte', childId: 'deep' } as const;
        const tasks = [task('lead', 'child', 10), task('child', 'deep', 20, DONE)];
        const infos = [chatInfoOf('child', { subagents: [again] }), chatInfoOf('deep', { status: 'needs-you', requests: [APPROVAL] })];

        expect(agentTree('lead', [row('child')], stores(tasks, infos), 'here')[0]!.agents).toMatchObject([
            { state: 'waiting', call: { toolUseId: 'spawn-new' } }
        ]);
    });

    test('an agent without a known task goes by its newest row, and says when it was stopped or waits', () => {
        const gone = { id: 'x', toolUseId: 'one', title: 'Gone', origin: 'ruimte', childId: 'gone' } as const;
        const below = (subagents: ChatInfo['subagents'], infos: ChatInfo[] = []) =>
            agentTree('lead', [row('child')], stores([task('lead', 'child', 10)], [chatInfoOf('child', { subagents }), ...infos]), 'here')[0]!.agents;

        expect(
            below([
                { ...gone, status: 'done' },
                { ...gone, id: 'y', toolUseId: 'two', status: 'failed', stopped: true }
            ])
        ).toMatchObject([{ state: 'cancelled', call: { toolUseId: 'two' } }]);
        expect(below([{ ...gone, status: 'running' }], [chatInfoOf('gone', { status: 'needs-you', requests: [APPROVAL] })])).toMatchObject([
            { state: 'waiting', wait: { kind: 'approval' } }
        ]);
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
        expect(troubleBelow(agents[0]!)?.wait).toMatchObject({ kind: 'approval', since: 60, ask: { detail: 'bun run move' } });
    });

    test('one whose turn is over while its agents go on is not at work itself', () => {
        const tasks = [task('lead', 'child', 10), task('child', 'deep', 20)];
        const agents = agentTree('lead', [row('child')], stores(tasks, [chatInfoOf('child')]), 'here');

        expect(agents[0]!.state).toBe('delegating');
        expect(agents[0]!.agents[0]!.state).toBe('running');
    });

    test('one whose agents all wait out a limit is paused as well', () => {
        const tasks = [task('lead', 'child', 10), task('child', 'deep', 20, { paused: { kind: 'usage', until: 500 } })];

        expect(agentTree('lead', [row('child')], stores(tasks, [chatInfoOf('child')]), 'here')[0]!.state).toBe('paused');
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
        expect(isFinished(tree(DONE, { status: 'failed' }))).toBe(false);
    });

    test('a failure below an agent shows on it only once that agent settled', () => {
        const trouble = (own: Partial<Task>) =>
            troubleBelow(
                agentTree('lead', [row('child')], stores([task('lead', 'child', 10, own), task('child', 'deep', 20, { status: 'failed' })]), 'here')[0]!
            )?.id;

        expect(trouble({})).toBeUndefined();
        expect(trouble(DONE)).toBe('deep');
    });
});
