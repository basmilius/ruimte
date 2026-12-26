import { describe, expect, test } from 'bun:test';
import type { ChatItem } from '@ruimte/contracts';
import { chatTurnProgress, FollowedTurn, type VoiceChatState } from './chat-turn.ts';

const running: ChatItem = { id: 'turn-1', kind: 'turn', createdAt: 1, turnId: 'turn-1', state: 'running', endedAt: null, costUsd: 0 };
const done: ChatItem = { ...running, state: 'done', endedAt: 5 };
const answer: ChatItem = { id: 'answer', kind: 'assistant', createdAt: 3, turnId: 'turn-1', text: 'All set.', streaming: false };
const approval: ChatItem = {
    id: 'approval',
    kind: 'approval',
    createdAt: 2,
    turnId: 'turn-1',
    toolUseId: 'tool-1',
    toolName: 'Bash',
    input: { description: 'Run the tests' },
    decision: 'pending'
} as ChatItem;

function chat(items: ChatItem[], status: VoiceChatState['info']['status'], activeTurnId: string | null): VoiceChatState {
    return { items, info: { status, activeTurnId } };
}

describe('chatTurnProgress', () => {
    test('waits only while the chat runs this very turn and asks for the person', () => {
        expect(chatTurnProgress(chat([running, approval], 'needs-you', 'turn-1'), 'turn-1')).toEqual({ kind: 'running', waiting: true });
        expect(chatTurnProgress(chat([running, approval], 'needs-you', 'turn-2'), 'turn-1')).toEqual({ kind: 'running', waiting: false });
    });
});

describe('FollowedTurn', () => {
    test('tells each wait once and a later wait again', () => {
        const turn = new FollowedTurn('turn-1');
        const waiting = chat([running, approval], 'needs-you', 'turn-1');
        const working = chat([running], 'running', 'turn-1');

        expect(turn.observe(waiting)).toEqual({ kind: 'waits', count: 1, waits: ['approval for Bash: Run the tests'] });
        expect(turn.observe(waiting)).toEqual({ kind: 'quiet' });
        expect(turn.observe(working)).toEqual({ kind: 'quiet' });
        expect(turn.observe(waiting)).toMatchObject({ kind: 'waits', count: 2 });
    });

    function asking(...ids: string[]): VoiceChatState {
        return {
            items: [running, approval],
            info: {
                status: 'needs-you',
                activeTurnId: 'turn-1',
                requests: ids.map((requestId) => ({ requestId, itemId: requestId, kind: 'approval' as const, createdAt: 1 }))
            }
        };
    }

    test('tells a request of the turn it stands queued behind, and each further one beside it, once', () => {
        const turn = new FollowedTurn('turn-2');

        expect(turn.observe(asking('r1'))).toEqual({ kind: 'waits', count: 1, waits: ['approval for Bash: Run the tests'] });
        expect(turn.observe(asking('r1', 'r2'))).toMatchObject({ kind: 'waits', count: 2 });
        expect(turn.observe(asking('r1', 'r2'))).toEqual({ kind: 'quiet' });
        expect(turn.observe(asking('r2'))).toEqual({ kind: 'quiet' });
    });

    test('tells what the chat asked before only when the followed turn itself waits on it', () => {
        const open = [{ requestId: 'r1' }];

        expect(new FollowedTurn('turn-2', open).observe(asking('r1'))).toEqual({ kind: 'quiet' });
        expect(new FollowedTurn('turn-1', open).observe(asking('r1'))).toMatchObject({ kind: 'waits', count: 1 });
    });

    test('goes on with the running turn once a steer that waited in the queue joins it', () => {
        const turn = new FollowedTurn('turn-2');
        const queued = { id: 'queued-1', text: 'Also lint', createdAt: 2, turnId: 'turn-2' };
        const steered: ChatItem = { id: 'user-queued-1', kind: 'user', createdAt: 2, turnId: 'turn-1', text: 'Also lint' };

        expect(turn.observe({ items: [running], info: { status: 'running', activeTurnId: 'turn-1', queue: [queued] } })).toEqual({ kind: 'quiet' });
        expect(turn.observe(chat([running, steered], 'running', 'turn-1'))).toEqual({ kind: 'quiet' });
        expect(turn.turnId).toBe('turn-1');
        expect(turn.observe(chat([done, steered, answer], 'idle', null))).toEqual({ kind: 'settled', completion: { state: 'done', answer: 'All set.' } });
    });

    test('ends at the settled turn', () => {
        const turn = new FollowedTurn('turn-1');

        expect(turn.observe(chat([done, answer], 'idle', null))).toEqual({ kind: 'settled', completion: { state: 'done', answer: 'All set.' } });
    });
});
