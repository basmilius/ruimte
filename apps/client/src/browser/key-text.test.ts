import { describe, expect, test } from 'bun:test';
import { keyText } from './key-text';

describe('keyText', () => {
    test('a character types itself', () => {
        expect(keyText('a')).toBe('a');
        expect(keyText('é')).toBe('é');
    });

    test('a character outside the BMP types itself', () => {
        expect(keyText('😀')).toBe('😀');
        expect(keyText('𝒳')).toBe('𝒳');
    });

    test('a named key types nothing', () => {
        expect(keyText('Enter')).toBeNull();
        expect(keyText('Dead')).toBeNull();
        expect(keyText('')).toBeNull();
    });
});
