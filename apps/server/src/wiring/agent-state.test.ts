import { describe, expect, test } from 'bun:test';
import type { AgentStatus, ChatTurnItem } from '@ruimte/contracts';
import { agentStates, type AgentStateSources } from './agent-state.ts';

function sources(
    statuses: Record<string, AgentStatus>,
    cancelled: string[],
    turns: Record<string, ChatTurnItem['state']> = {},
    stored: readonly string[] = []
): AgentStateSources {
    return {
        outbox: { owes: () => false },
        lineage: { endedAt: () => null, startedBy: () => null },
        chats: {
            get: (id: string) => (statuses[id] === undefined ? undefined : { info: { status: statuses[id] } }),
            hasStored: async (id: string) => stored.includes(id),
            cancel: (id: string) => {
                cancelled.push(id);
            },
            lastTurn: async (id: string) => (turns[id] === undefined ? null : { kind: 'turn', state: turns[id] })
        },
        sessions: { get: () => undefined },
        tasks: { openFor: () => undefined },
        now: () => 0
    } as unknown as AgentStateSources;
}

describe('agentStates', () => {
    test('cancels the turn of a chat that works or waits on a person, and nothing else', async () => {
        const cancelled: string[] = [];
        const host = agentStates(sources({ busy: 'running', asking: 'needs-you', resting: 'idle' }, cancelled));
        expect(await host.cancelTurn('busy', 'lead')).toBe('turn');
        expect(await host.cancelTurn('asking', 'lead')).toBe('turn');
        expect(await host.cancelTurn('resting', 'lead')).toBe('none');
        expect(await host.cancelTurn('terminal', 'lead')).toBe('none');
        expect(cancelled).toEqual(['busy', 'asking']);
    });

    test('a chat at rest whose last turn was stopped reads stopped, loaded or only on disk', async () => {
        const host = agentStates(
            sources({ halted: 'idle', finished: 'idle', busy: 'running' }, [], { halted: 'aborted', finished: 'done', busy: 'aborted', resting: 'aborted' }, [
                'resting'
            ])
        );
        expect(await host.stateOf('halted')).toBe('stopped');
        expect(await host.stateOf('resting')).toBe('stopped');
        expect(await host.stateOf('finished')).toBe('idle');
        expect(await host.stateOf('busy')).toBe('running');
    });

    test('a chat that waits for the task that prepares its worktree still owes its start', async () => {
        const quiet = sources({ waiting: 'idle' }, []);
        const host = agentStates({ ...quiet, outbox: { owes: (kind) => kind === 'run-before-start' } });

        expect(await host.stateOf('waiting')).toBe('owed');
    });
});
