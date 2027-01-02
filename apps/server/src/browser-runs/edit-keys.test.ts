import { expect, test } from 'bun:test';
import { missingEdit } from './edit-keys.ts';

const CTRL = 2;
const META = 4;
const down = (key: string, modifiers: number) => ({ kind: 'key', phase: 'down', key, code: '', modifiers }) as const;

test('an edit is made for a chord the browser leaves alone, and for no other', () => {
    expect(missingEdit(down('a', CTRL), META)).toBe('selectAll');
    expect(missingEdit(down('a', META), META)).toBeNull();
    expect(missingEdit(down('z', 12), CTRL)).toBe('redo');
    expect(missingEdit(down('a', 0), META)).toBeNull();
    expect(missingEdit({ ...down('a', CTRL), phase: 'up' }, META)).toBeNull();
    expect(missingEdit(down('a', META), 0)).toBe('selectAll');
});
