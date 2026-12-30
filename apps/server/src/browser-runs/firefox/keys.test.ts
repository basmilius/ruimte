import { expect, test } from 'bun:test';
import { missingEdit, webDriverKey } from './keys.ts';

const down = (key: string, modifiers: number) => ({ kind: 'key', phase: 'down', key, code: '', modifiers }) as const;

test('a named key travels as the character WebDriver gives it, and one that types as itself', () => {
    expect(webDriverKey('Enter')).toBe('\uE006');
    expect(webDriverKey('F12')).toBe('\uE03C');
    expect(webDriverKey('é')).toBe('é');
    expect(() => webDriverKey('F13')).toThrow('F1 to F12');
});

test('an edit is made for a chord that is not of this platform, and for no other', () => {
    expect(missingEdit(down('a', 2), 'darwin')).toBe('selectAll');
    expect(missingEdit(down('a', 4), 'darwin')).toBeNull();
    expect(missingEdit(down('z', 12), 'linux')).toBe('redo');
    expect(missingEdit(down('a', 2), 'linux')).toBeNull();
    expect(missingEdit(down('a', 0), 'darwin')).toBeNull();
    expect(missingEdit({ ...down('a', 2), phase: 'up' }, 'darwin')).toBeNull();
});
