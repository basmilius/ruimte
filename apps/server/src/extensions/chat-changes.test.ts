import { describe, expect, test } from 'bun:test';
import { ChatChanges } from './chat-changes.ts';

function item(chatId: string, seq: number, id: string) {
    return { chatId, seq, event: { type: 'item', item: { id } } };
}

describe('ChatChanges', () => {
    test('names the items that came or changed after a seq, each once', () => {
        const changes = new ChatChanges();

        changes.heard(item('chat-1', 1, 'a'));
        changes.heard(item('chat-1', 2, 'b'));
        changes.heard({ chatId: 'chat-1', seq: 3, event: { type: 'delta', itemId: 'a' } });
        changes.heard({ chatId: 'chat-1', seq: 4, event: { type: 'info' } });

        expect(changes.seqOf('chat-1')).toBe(4);
        expect([...(changes.after('chat-1', 1) ?? [])]).toEqual(['b', 'a']);
        expect([...(changes.after('chat-1', 3) ?? [])]).toEqual([]);
    });

    test('cannot answer a seq from before it followed the chat, after a reset or past what it heard', () => {
        const changes = new ChatChanges();

        expect(changes.after('chat-1', 0)).toBeNull();
        expect(changes.seqOf('chat-1')).toBe(0);

        changes.heard(item('chat-1', 5, 'a'));
        changes.heard(item('chat-1', 6, 'b'));

        expect(changes.after('chat-1', 3)).toBeNull();
        expect(changes.after('chat-1', 7)).toBeNull();
        expect([...(changes.after('chat-1', 4) ?? [])]).toEqual(['a', 'b']);

        changes.heard({ chatId: 'chat-1', seq: 7, event: { type: 'reset' } });

        expect(changes.after('chat-1', 6)).toBeNull();
        expect([...(changes.after('chat-1', 7) ?? [])]).toEqual([]);
    });

    test('ignores an event the log did not number, and keeps each chat apart', () => {
        const changes = new ChatChanges();

        changes.heard({ chatId: 'chat-1', event: { type: 'item', item: { id: 'a' } } });
        changes.heard(item('chat-2', 1, 'b'));

        expect(changes.seqOf('chat-1')).toBe(0);
        expect([...(changes.after('chat-2', 0) ?? [])]).toEqual(['b']);
    });

    test('forgets a chat that is gone, which then reads whole until it is heard of again', () => {
        const changes = new ChatChanges();

        changes.heard(item('chat-1', 1, 'a'));
        changes.forget('chat-1');

        expect(changes.seqOf('chat-1')).toBe(0);
        expect(changes.after('chat-1', 0)).toBeNull();

        changes.heard(item('chat-1', 2, 'b'));

        expect([...(changes.after('chat-1', 1) ?? [])]).toEqual(['b']);
    });

    test('follows at most 500 chats, letting go of the one heard of longest ago', () => {
        const changes = new ChatChanges();

        for (let i = 0; i < 500; i++) {
            changes.heard(item(`chat-${i}`, 1, 'a'));
        }

        changes.heard(item('chat-0', 2, 'b'));
        changes.heard(item('chat-500', 1, 'a'));

        expect(changes.seqOf('chat-0')).toBe(2);
        expect(changes.seqOf('chat-1')).toBe(0);
        expect(changes.seqOf('chat-500')).toBe(1);
    });
});
