import { describe, expect, test } from 'bun:test';
import type { UiTableColumn } from '@adecore/agents-react/chat/ui';
import { askedOrder, cellOf, headOf, homeColumns, placesOf, toneOf, widestColumn } from './table-cells';

const URL = 'https://code.example/atlas/7';

function column(key: string, patch: Partial<UiTableColumn> = {}): UiTableColumn {
    return { key, title: key, as: 'text', ...patch };
}

describe('the heads of a table', () => {
    test('read a key as words, and keep a title an agent gave', () => {
        expect(['project', 'resetsAt', 'left_at', 'cli'].map(headOf)).toEqual(['Project', 'Resets at', 'Left at', 'CLI']);

        const columns = homeColumns([column('author'), column('failed', { title: 'Failed jobs' })], [], true);
        expect(columns.map(({ title }) => title)).toEqual(['Author', 'Failed jobs']);
    });

    test('leave out what a row carries for its link and its mark, unless an agent asked for it', () => {
        const columns = [column('title'), column('url'), column('projectId')];

        expect(homeColumns(columns, [], false).map(({ key }) => key)).toEqual(['title']);
        expect(homeColumns(columns, [], true)).toHaveLength(3);
    });
});

describe('a cell', () => {
    test('writes a number as a name only in a row that links to one', () => {
        expect(cellOf({ number: 1024, url: URL }, column('number')).text).toBe('#1024');
        expect(cellOf({ number: 7 }, column('number')).text).toBe('7');
    });

    test('keeps a value its column cannot read as it was written', () => {
        expect(cellOf({ used: 'unknown' }, column('used', { as: 'percent' })).text).toBe('unknown');
        expect(cellOf({ at: 'tomorrow' }, column('at', { as: 'date' })).text).toBe('tomorrow');
        expect(cellOf({}, column('used')).text).toBe('');
    });

    test('takes the tone its agent named, and else that of a state Home knows', () => {
        expect(toneOf('failed', column('state'))).toBe('danger');
        expect(toneOf('failed', column('state', { tones: { failed: 'warning' } }))).toBe('warning');
        expect(toneOf('failed', column('result'))).toBe('neutral');
    });
});

describe('the column that takes the room', () => {
    test('is the title, else the text with the most to say', () => {
        const rows = [{ repo: 'atlas', commits: 4, what: 'A new start page', title: 'Go' }];

        expect(widestColumn([column('repo'), column('what'), column('title')], rows)).toBe('title');
        expect(widestColumn([column('repo'), column('commits', { as: 'number' }), column('what')], rows)).toBe('what');
        expect(widestColumn([column('commits', { as: 'number' })], rows)).toBeNull();
    });
});

describe('the order of the rows', () => {
    const rows = [{ used: 20 }, {}, { used: 100 }, { used: 'unknown' }, { used: 20 }];
    const columns = [column('used', { as: 'number' })];

    test('is by value, with words after numbers and empty cells last in both directions', () => {
        expect(placesOf(rows, columns, { key: 'used', descending: false })).toEqual([0, 4, 2, 3, 1]);
        expect(placesOf(rows, columns, { key: 'used', descending: true })).toEqual([2, 0, 4, 3, 1]);
        expect(placesOf(rows, columns, null)).toEqual([0, 1, 2, 3, 4]);
    });

    test('comes from what the agent asked for, where such a column stands', () => {
        expect(askedOrder('used desc', columns)).toEqual({ key: 'used', descending: true });
        expect(askedOrder('used', columns)).toEqual({ key: 'used', descending: false });
        expect(askedOrder('gone', columns)).toBeNull();
        expect(askedOrder(undefined, columns)).toBeNull();
    });
});
