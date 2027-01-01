import { expect, test } from 'bun:test';
import { webDriverKey } from './keys.ts';

test('a named key travels as the character WebDriver gives it, and one that types as itself', () => {
    expect(webDriverKey('Enter')).toBe('\uE006');
    expect(webDriverKey('F12')).toBe('\uE03C');
    expect(webDriverKey('é')).toBe('é');
    expect(() => webDriverKey('F13')).toThrow('F1 to F12');
});
