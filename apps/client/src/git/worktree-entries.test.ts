import { expect, test } from 'bun:test';
import type { ChatInfo, Worktree, WorktreeSet } from '@ruimte/contracts';
import type { WorktreeNode } from '@/controllers/worktrees';
import { worktreeEntries, type AgentStates } from '@/git/worktree-entries';
import { endpointKey } from '@/state/keys';
import { chatInfoOf } from '../../testing/chat-info';

const RUN = { launchId: 'tests', name: 'Unit tests', endedAt: 500, commit: 'b81d03e', changed: false };
const RED = { result: { ...RUN, exitCode: 1 } };
const GREEN = { result: { ...RUN, exitCode: 0 } };
const TREE: Worktree = { path: '/trees/one', branch: 'agent/one', nodeId: 'one' };
const CHAT: WorktreeNode = { id: 'one', kind: 'chat', title: 'Round totals', cwd: TREE.path };

function states(chats: Record<string, Partial<ChatInfo>> = {}): AgentStates {
    return {
        sessions: {},
        chats: Object.fromEntries(Object.entries(chats).map(([id, info]) => [endpointKey('local', id), { info: chatInfoOf(id, info) }])),
        tasks: {},
        waitingSince: new Map(),
        cards: new Map(),
        endpointId: 'local'
    };
}

function groupOf(worktree: Partial<Worktree>, info: Partial<ChatInfo> | null): string | undefined {
    return worktreeEntries([{ ...TREE, ...worktree }], [], info === null ? [] : [CHAT], states(info === null ? {} : { one: info }))[0]?.group;
}

const WORKING: Partial<ChatInfo> = { status: 'running', running: true, activeTurnId: 'turn-1' };
const USED: Partial<ChatInfo> = { usage: { turns: 1, contextTokens: 0, contextWindow: null, costUsd: 0 } };
const ASKING: Partial<ChatInfo> = { status: 'needs-you', running: true, activeTurnId: 'turn-1' };

test('a worktree is in the group of what matters most in it', () => {
    expect(groupOf({}, null)).toBe('noAgent');
    expect(groupOf({ tests: GREEN }, USED)).toBe('finished');
    expect(groupOf({}, {})).toBe('noAgent');
    expect(groupOf({ tests: GREEN }, WORKING)).toBe('working');
    expect(groupOf({ tests: RED }, {})).toBe('failed');
    expect(groupOf({ tests: RED }, null)).toBe('failed');
    expect(groupOf({ tests: RED }, WORKING)).toBe('failed');
    expect(groupOf({ tests: RED }, ASKING)).toBe('needsYou');
});

test('a merge that stopped waits on a person, unless an agent is at it', () => {
    const stopped = { work: { changed: 1, untracked: 0, ahead: 0, operation: 'merge' as const } };

    expect(groupOf(stopped, {})).toBe('needsYou');
    expect(groupOf(stopped, WORKING)).toBe('working');
});

test('the agent that waits gives the row its name, before the one the worktree was made for', () => {
    const second: WorktreeNode = { id: 'two', kind: 'chat', title: 'Write tests', cwd: TREE.path };
    const [entry] = worktreeEntries([TREE], [], [CHAT, second], states({ one: {}, two: ASKING }));

    expect(entry).toMatchObject({ title: 'Write tests, Round totals', agent: { id: 'two' } });
});

test('a plain shell in a worktree is no agent', () => {
    const shell: WorktreeNode = { id: 'shell', kind: 'terminal', title: 'Shell', cwd: TREE.path };

    expect(worktreeEntries([TREE], [], [shell], states())[0]).toMatchObject({ group: 'noAgent', title: 'agent/one', agent: null });
});

test('a set is one row, which failed once the tests of one repository did', () => {
    const set: WorktreeSet = {
        path: '/trees/set',
        branch: 'agent/set',
        members: [
            { label: 'api', main: '/api', path: '/trees/set/api', tests: GREEN },
            { label: 'web', main: '/web', path: '/trees/set/web', tests: RED }
        ],
        skipped: []
    };
    const entries = worktreeEntries([{ path: '/trees/set/api', branch: 'agent/set' }], [set], [], states());

    expect(entries.map(({ worktree, group, since }) => ({ path: worktree.path, group, since }))).toEqual([{ path: '/trees/set', group: 'failed', since: 500 }]);
});
