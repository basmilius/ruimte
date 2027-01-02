import { describe, expect, test } from 'bun:test';
import { applyEvent, type ChatState } from '@adecore/agents-react/state';
import type { ChatInfo, ChatItem } from '@ruimte/contracts';
import { chatTurnProgress, FollowedTurn, type VoiceChatCompletion } from '@ruimte/voice';
import { followedState } from '@/voice/chat-follow-up';

/* How the controller reads a followed turn: what this window holds of the chat, through the shared progress of `@ruimte/voice`. */
function chatCompletion(chat: ChatState, turnId: string): VoiceChatCompletion | null {
    const progress = chatTurnProgress(followedState(chat, turnId), turnId);

    return progress.kind === 'settled' ? progress.completion : null;
}

function state(items: ChatItem[]): ChatState {
    const byId = Object.fromEntries(items.map((item) => [item.id, item]));
    return { info: {} as ChatInfo, items: byId, structure: byId, order: items.map((item) => item.id) };
}

describe('voice AI Chat follow-up in this window', () => {
    test('settles a long turn whose own item sits before the page this client holds', () => {
        const info = { activeTurnId: 'tracked', status: 'running' } as ChatInfo;
        // The newest page of a thread whose turn item is too far back to be on it.
        const page: ChatItem[] = [
            ...Array.from({ length: 59 }, (_, i): ChatItem => ({
                id: `read-${i}`,
                kind: 'tool',
                createdAt: i,
                turnId: 'tracked',
                toolUseId: `read-${i}`,
                name: 'Read',
                input: {},
                output: 'ok',
                state: 'done',
                parentToolUseId: null
            })),
            { id: 'answer', kind: 'assistant', createdAt: 60, turnId: 'tracked', text: 'All done.', streaming: false }
        ];
        let chat: ChatState = { ...state(page), info, history: { start: 1, cursor: 'g:1' } };
        expect(chatCompletion(chat, 'tracked')).toBeNull();

        // The turn settles at its own place in the thread, before the page, and the chat goes idle.
        const settled: ChatItem = { id: 'tracked', kind: 'turn', createdAt: 0, turnId: 'tracked', state: 'done', endedAt: 61, costUsd: 0 };
        chat = applyEvent(chat, { type: 'item', item: settled, historyIndex: 0 });
        chat = applyEvent(chat, { type: 'info', info: { ...info, activeTurnId: null, status: 'idle' } });
        expect(chatCompletion(chat, 'tracked')).toEqual({ state: 'done', answer: 'All done.' });
        const offPageItems = { ...chat.items, tracked: { ...settled, state: 'aborted' as const } };
        chat = { ...chat, items: offPageItems, structure: offPageItems };
        expect(chat.order).not.toContain('tracked');
        expect(chatCompletion(chat, 'tracked')).toEqual({ state: 'aborted', answer: 'All done.' });
    });

    test('a steer that joined a long turn ends the way that turn does, also when its own item sits before the page', () => {
        const queued = { id: 'queued', text: 'Also lint', createdAt: 2, turnId: 'steer' };
        const read: ChatItem = { id: 'reply', kind: 'assistant', createdAt: 1, turnId: 'long', text: 'On it.', streaming: false };
        const steered: ChatItem = { id: 'user-queued', kind: 'user', createdAt: 2, turnId: 'long', text: 'Also lint' };
        const aborted: ChatItem = { id: 'long', kind: 'turn', createdAt: 0, turnId: 'long', state: 'aborted', endedAt: 3, costUsd: 0 };
        const turn = new FollowedTurn('steer');
        const running = { activeTurnId: 'long', status: 'running' } as ChatInfo;

        expect(turn.observe(followedState({ ...state([read]), info: { ...running, queue: [queued] } }, turn.turnId))).toEqual({ kind: 'quiet' });
        expect(turn.observe(followedState({ ...state([read, steered]), info: running }, turn.turnId))).toEqual({ kind: 'quiet' });

        const page = state([read, steered]);
        const ended = { ...page, items: { ...page.items, long: aborted }, info: { ...running, activeTurnId: null, status: 'idle' as const } };
        expect(turn.observe(followedState(ended, turn.turnId))).toEqual({ kind: 'settled', completion: { state: 'aborted', answer: 'On it.' } });
    });

    test('a chat names only the requests that still wait, in the order this window holds them', () => {
        const chat = state([
            { id: 'ask', kind: 'question', createdAt: 1, turnId: 't', state: 'pending', questions: [{ question: 'Which file?' }] } as never,
            { id: 'second', kind: 'question', createdAt: 2, turnId: 't', state: 'pending', questions: [{ question: 'Which branch?' }] } as never,
            { id: 'orphan', kind: 'question', createdAt: 3, turnId: 't', state: 'pending', questions: [{ question: 'Do not show this' }] } as never,
            { id: 'done', kind: 'note', createdAt: 2, turnId: 't', level: 'info', text: 'Noted' }
        ]);
        chat.order = ['second', 'missing', 'ask', 'done'];
        chat.info = { activeTurnId: 't', status: 'needs-you' } as ChatInfo;
        expect(new FollowedTurn('t').observe(followedState(chat, 't'))).toEqual({
            kind: 'waits',
            count: 1,
            waits: ['question: Which branch?', 'question: Which file?']
        });
    });
});
