import { expect, test } from 'bun:test';
import type { ChatItem } from '@ruimte/contracts';
import { lastLineOf } from './last-line.ts';

const said = (text: string, more: object = {}): ChatItem => ({ id: text, kind: 'assistant', text, streaming: false, ...more }) as ChatItem;
const asked = (text: string): ChatItem => ({ id: text, kind: 'user', text }) as ChatItem;

test.each([
    ['## The **dense** table\n\nIt has six columns.', 'The dense table'],
    ['- See [the page](./index.html) in `pricing_v2`', 'See the page in pricing_v2'],
    ['```html\n<h1>Pricing</h1>\n```', '<h1>Pricing</h1>'],
    ['---\n\n1. First step', 'First step']
])('the line of %j reads as plain text', (text, line) => {
    expect(lastLineOf([said(text)])).toBe(line);
});

test('the last words are those of the chat itself, not of a person, a subagent or an empty reply', () => {
    expect(lastLineOf([said('First'), said('Second'), said('From a subagent', { parentToolUseId: 'task-1' }), said('  '), asked('Thanks')])).toBe('Second');
});

test('an error the chat stopped on counts as its last words', () => {
    expect(lastLineOf([said('Working on it'), { id: 'n', kind: 'note', level: 'error', text: 'The CLI stopped' } as ChatItem])).toBe('The CLI stopped');
});

test('a chat that said nothing has no line, and a long one is cut', () => {
    expect(lastLineOf([asked('Make it bold')])).toBeUndefined();
    expect(lastLineOf([said('a'.repeat(5000))])).toHaveLength(300);
});
