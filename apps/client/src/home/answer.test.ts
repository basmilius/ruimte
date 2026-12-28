import { describe, expect, test } from 'bun:test';
import { showsAnswer } from './answer';

const MINUTE = 60_000;
const said = { status: 'idle', answer: { id: 'answer', createdAt: 0 }, endedAt: null, dismissed: null, now: MINUTE };

describe('the latest answer over the prompt box', () => {
    test('stands for a while after the chat is done, and goes once a person put it away', () => {
        expect(showsAnswer(said)).toBe(true);
        expect(showsAnswer({ ...said, now: 11 * MINUTE })).toBe(false);
        expect(showsAnswer({ ...said, dismissed: 'answer' })).toBe(false);
        expect(showsAnswer({ ...said, dismissed: 'the one before' })).toBe(true);
    });

    test('counts from the end of the turn, which began its answer long before', () => {
        expect(showsAnswer({ ...said, now: 31 * MINUTE, endedAt: 30 * MINUTE })).toBe(true);
        expect(showsAnswer({ ...said, now: 41 * MINUTE, endedAt: 30 * MINUTE })).toBe(false);
    });

    test('stays however old it is while the chat works or waits for the person', () => {
        const old = { ...said, now: 60 * MINUTE };
        expect(showsAnswer({ ...old, status: 'running' })).toBe(true);
        expect(showsAnswer({ ...old, status: 'needs-you' })).toBe(true);
    });
});
