import { describe, expect, test } from 'bun:test';
import { moveRefusal, type MoveRefusalDeps } from './move-refusal.ts';

type Task = ReturnType<MoveRefusalDeps['tasks']['involving']>[number];
type Entry = { target: string; kind: string; notBefore: number };

function deps(overrides: Partial<MoveRefusalDeps> = {}): MoveRefusalDeps {
    return {
        inChats: () => true,
        working: () => false,
        lineage: { startedBy: () => null },
        agents: { under: () => [], rooted: () => false, working: () => false },
        tasks: { involving: () => [] },
        outbox: outbox(),
        notices: { waiting: () => [] },
        ...overrides
    };
}

function outbox(...rows: Entry[]): MoveRefusalDeps['outbox'] {
    return {
        ofTarget: (target) => rows.filter((entry) => entry.target === target),
        owed: (kind, target) => rows.find((entry) => entry.kind === kind && entry.target === target)
    };
}

describe('moveRefusal', () => {
    test('lets a quiet chat in Chats go', () => {
        expect(moveRefusal('chat-1', deps())).toBeNull();
    });

    test.each([
        ['not-in-chats', { inChats: () => false }],
        ['working', { working: () => true }],
        ['messages', { notices: { waiting: () => [{}] } }]
    ] as const)('refuses with %s', (reason, overrides) => {
        expect(moveRefusal('chat-1', deps(overrides))).toEqual({ reason });
    });

    test('refuses a chat an agent opened', () => {
        expect(moveRefusal('chat-1', deps({ lineage: { startedBy: () => 'chat-0' } }))).toEqual({ reason: 'agents' });
    });

    test('refuses a chat with an agent that cannot leave its place', () => {
        expect(moveRefusal('chat-1', deps({ agents: { under: () => [], rooted: () => true, working: () => false } }))).toEqual({ reason: 'agents' });
    });

    test('refuses while an agent of the chat works, and lets the chat go once its agents are done', () => {
        const under = (): string[] => ['agent-1', 'agent-2'];
        expect(moveRefusal('chat-1', deps({ agents: { under, rooted: () => false, working: (id) => id === 'agent-2' } }))).toEqual({ reason: 'tasks' });
        expect(moveRefusal('chat-1', deps({ agents: { under, rooted: () => false, working: () => false } }))).toBeNull();
    });

    test('refuses an open task of the chat or of an agent under it, and no settled one', () => {
        const agents = { under: () => ['agent-1'], rooted: () => false, working: () => false };
        const only = (owner: string, status: Task['status']): MoveRefusalDeps['tasks'] => ({ involving: (id) => (id === owner ? [{ status }] : []) });
        expect(moveRefusal('chat-1', deps({ agents, tasks: only('chat-1', 'open') }))).toEqual({ reason: 'tasks' });
        expect(moveRefusal('chat-1', deps({ agents, tasks: only('agent-1', 'open') }))).toEqual({ reason: 'tasks' });
        expect(moveRefusal('chat-1', deps({ agents, tasks: only('agent-1', 'done') }))).toBeNull();
    });

    test('refuses a chat the outbox owes work, with the moment of a resume after a limit', () => {
        const wake = { target: 'chat-1', kind: 'resume-run', notBefore: 5 };
        expect(moveRefusal('chat-1', deps({ outbox: outbox(wake) }))).toEqual({ reason: 'owed' });
        const limit = { target: 'chat-1', kind: 'resume-limit', notBefore: 1_700_000_000_000 };
        expect(moveRefusal('chat-1', deps({ outbox: outbox(wake, limit) }))).toEqual({ reason: 'owed', at: 1_700_000_000_000 });
        expect(moveRefusal('chat-1', deps({ outbox: outbox({ ...wake, target: 'chat-2' }) }))).toBeNull();
    });

    test('names the first reason in the order of the plan', () => {
        const busy = deps({ working: () => true, lineage: { startedBy: () => 'chat-0' } });
        expect(moveRefusal('chat-1', busy)).toEqual({ reason: 'working' });
        expect(moveRefusal('chat-1', { ...busy, inChats: () => false })).toEqual({ reason: 'not-in-chats' });
    });
});
