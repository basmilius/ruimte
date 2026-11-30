import { expect, test } from 'bun:test';
import { mergeSelection } from '@/state/selection';

test('replace forgets what was selected, add never drops anything, and toggle takes out what was already selected', () => {
    expect(mergeSelection(['a', 'b'], ['c'], 'replace')).toEqual(['c']);
    expect(mergeSelection(['a', 'b'], ['b', 'c'], 'add')).toEqual(['a', 'b', 'c']);
    expect(mergeSelection(['a', 'b'], ['b', 'c'], 'toggle')).toEqual(['a', 'c']);
});
