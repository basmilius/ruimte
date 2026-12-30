import { describe, expect, test } from 'bun:test';
import type { ChatState } from '@adecore/agents-react/state';
import { answerView, lastExchange, partsOf, type Exchange } from './answer';

function threadOf(...items: Record<string, unknown>[]): Pick<ChatState, 'items' | 'order'> {
    const all = items.map((item, index) => ({ id: `item-${index}`, createdAt: index, parentToolUseId: null, ...item }));

    return { order: all.map(({ id }) => id), items: Object.fromEntries(all.map((item) => [item.id, item])) } as unknown as ChatState;
}

function asks(text: string) {
    return { kind: 'user', text };
}

function says(text: string, more = {}) {
    return { kind: 'assistant', text, ...more };
}

function calls(name: string, state = 'done') {
    return { kind: 'tool', name, state };
}

describe('the last question of a chat', () => {
    test('has the last words of its own turn, and not those of a sub-agent or of the question before', () => {
        const thread = threadOf(
            asks('First?'),
            says('One.'),
            asks('Second?'),
            says('Let me look.'),
            says('Two.'),
            says('Inside.', { parentToolUseId: 'task' })
        );

        expect(lastExchange(thread)).toMatchObject({ question: 'Second?', before: 'First?', answer: { text: 'Two.' }, failure: null, changesPage: false });
        expect(lastExchange(threadOf(asks('First?'), says('One.'), asks('Second?')))?.answer).toBeNull();
        expect(lastExchange(undefined)).toBeNull();
    });

    test('failed only while nothing was said after the error', () => {
        const failed = [asks('What broke?'), says('Two builds.'), { kind: 'note', level: 'error', text: 'Out of room.' }];

        expect(lastExchange(threadOf(...failed))).toMatchObject({ answer: { text: 'Two builds.' }, failure: 'Out of room.' });
        expect(lastExchange(threadOf(...failed, says('Both are fixed.')))).toMatchObject({ answer: { text: 'Both are fixed.' }, failure: null });
    });

    test('is a change of the page once a tool wrote it, unless the reply answers something too', () => {
        const wrote = [asks('Show my reviews'), calls('mcp__ruimte__home_layout')];

        expect(lastExchange(threadOf(...wrote, says('Your reviews are on the page.')))?.changesPage).toBe(true);
        expect(lastExchange(threadOf(asks('Show my reviews'), calls('ruimte/home_fill'), says('Done.')))?.changesPage).toBe(true);
        expect(lastExchange(threadOf(...wrote, says('Three wait.', { ui: [{}] })))?.changesPage).toBe(false);
        expect(lastExchange(threadOf(asks('What is there?'), calls('mcp__ruimte__home_read'), says('Two cards.')))?.changesPage).toBe(false);
    });

    test('is no change of the page when the last write was refused', () => {
        const refused = [asks('Show my projects'), calls('ruimte/home_layout'), calls('ruimte/home_fill', 'error')];

        expect(lastExchange(threadOf(...refused, says('I cannot list them.')))?.changesPage).toBe(false);
        expect(lastExchange(threadOf(...refused, calls('ruimte/home_fill'), says('Done.')))?.changesPage).toBe(true);
    });

    test('only placed cards until one was filled', () => {
        const placed = [asks('Show my projects'), calls('ruimte/home_layout')];

        expect(lastExchange(threadOf(...placed, says('I cannot list them.')))?.onlyPlaced).toBe(true);
        expect(lastExchange(threadOf(...placed, calls('ruimte/home_fill', 'error')))?.onlyPlaced).toBe(true);
        expect(lastExchange(threadOf(...placed, calls('ruimte/home_fill'), says('Done.')))?.onlyPlaced).toBe(false);
    });
});

describe('the parts of an answer', () => {
    const text = 'Nine changed.\n\n<block>\n\nMostly fixes.';
    const start = text.indexOf('<block>');

    test('keep its blocks between the words around them', () => {
        const block = { start, end: start + 7, complete: true };

        expect(partsOf({ text })).toEqual([{ kind: 'words', text }]);
        expect(partsOf({ text, ui: [block] })).toEqual([
            { kind: 'words', text: 'Nine changed.' },
            { kind: 'block', block },
            { kind: 'words', text: 'Mostly fixes.' }
        ]);
    });

    test('end at a block that is still being written', () => {
        expect(partsOf({ text, ui: [{ start, end: start + 3, complete: false }] })).toEqual([{ kind: 'words', text: 'Nine changed.' }]);
    });
});

describe('how the last question stands over the prompt box', () => {
    const answered = { answer: { text: 'Three.' }, before: null, failure: null, changesPage: false } as Exchange;
    const silent = { ...answered, answer: null };
    const standing = { exchange: answered, running: false, put: undefined, followed: true };

    test('is a line until there are words, and then open', () => {
        expect(answerView({ ...standing, exchange: silent, running: true })).toBe('working');
        expect(answerView({ ...standing, running: true })).toBe('open');
        expect(answerView({ ...standing, exchange: { ...silent, before: 'Which ones?' }, running: true })).toBe('open');
        expect(answerView(standing)).toBe('open');
    });

    test('is folded for an answer from before Home opened, and as the person put it otherwise', () => {
        expect(answerView({ ...standing, followed: false })).toBe('folded');
        expect(answerView({ ...standing, followed: false, put: 'open' })).toBe('open');
        expect(answerView({ ...standing, put: 'folded' })).toBe('folded');
        expect(answerView({ ...standing, put: 'closed' })).toBe('none');
    });

    test('says that the page changed only when it just did', () => {
        const changed = { ...answered, changesPage: true };

        expect(answerView({ ...standing, exchange: changed, running: true })).toBe('working');
        expect(answerView({ ...standing, exchange: changed })).toBe('updated');
        expect(answerView({ ...standing, exchange: changed, followed: false })).toBe('none');
        expect(answerView({ ...standing, exchange: { ...changed, failure: 'Out of room.' } })).toBe('open');
    });

    test('shows what the agent said when it only placed cards, which the machine may have taken back', () => {
        const placed = { ...answered, changesPage: true, onlyPlaced: true };

        expect(answerView({ ...standing, exchange: placed, running: true })).toBe('working');
        expect(answerView({ ...standing, exchange: placed })).toBe('open');
        expect(answerView({ ...standing, exchange: { ...placed, answer: null } })).toBe('none');
    });
});
