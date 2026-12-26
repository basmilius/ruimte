import { describe, expect, test } from 'bun:test';
import { matchName, normalizedName, resolveNames } from './names.ts';

const targets = [
    { id: 'a', name: 'Chat Test' },
    { id: 'b', name: 'Chat Test Two' },
    { id: 'c', name: 'Café notes' }
];

describe('spoken names', () => {
    test('ignore accents, case and punctuation', () => {
        expect(normalizedName('  Café-Notes! ')).toBe('cafe notes');
        expect(matchName('cafe notes', targets)).toEqual({ status: 'found', value: targets[2]! });
    });

    test('an exact name wins over a partial one, and two partial ones are the person’s to choose', () => {
        expect(matchName('chat test', targets)).toEqual({ status: 'found', value: targets[0]! });
        expect(matchName('chat', targets)).toEqual({ status: 'ambiguous', candidates: [targets[0]!, targets[1]!] });
        expect(matchName('release', targets)).toEqual({ status: 'missing' });
        expect(matchName('!!', targets)).toEqual({ status: 'missing' });
    });

    test('a name in another script or of symbols alone matches only what was said', () => {
        const notes = { id: 'd', name: 'Notes' };
        const chats = ['会议记录', 'Заметки', 'हिन्दी', '한국어', '🎉'].map((name, index) => ({ id: `chat-${index}`, name }));
        for (const chat of chats) {
            expect(matchName(chat.name, [...chats, notes])).toEqual({ status: 'found', value: chat });
        }
        expect(matchName('会议', [...chats, notes])).toEqual({ status: 'found', value: chats[0]! });
        expect(matchName('note', [...chats, notes])).toEqual({ status: 'found', value: notes });
        expect(matchName('release', chats)).toEqual({ status: 'missing' });
        expect(matchName('天气', chats)).toEqual({ status: 'missing' });
        expect(matchName('🚀', chats)).toEqual({ status: 'missing' });
    });

    test('a blank name is never matched', () => {
        const blank = { id: 'blank', name: ' ' };
        expect(matchName('release', [blank])).toEqual({ status: 'missing' });
        expect(matchName('', [blank])).toEqual({ status: 'missing' });
    });

    test('every name resolves on its own, and a target two names found is found once', () => {
        expect(resolveNames(['chat test', 'Chat Test', 'chat', 'release'], (name) => matchName(name, targets))).toEqual({
            found: [targets[0]!],
            ambiguous: [{ name: 'chat', candidates: [targets[0]!, targets[1]!] }],
            missing: ['release']
        });
    });
});
