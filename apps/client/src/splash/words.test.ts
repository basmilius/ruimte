import { describe, expect, test } from 'bun:test';
import { loadingWord } from '@/splash/words';

describe('the word of the spinner on the splash screen', () => {
    test('is in the language a person picked', () => {
        expect(loadingWord(JSON.stringify({ language: 'nl' }), ['en-US'])).toBe('Laden');
        expect(loadingWord(JSON.stringify({ language: 'en' }), ['nl-NL'])).toBe('Loading');
    });

    test('follows the system without a choice', () => {
        expect(loadingWord(JSON.stringify({ language: 'system' }), ['nl-BE'])).toBe('Laden');
        expect(loadingWord(null, ['nl-NL', 'en-US'])).toBe('Laden');
    });

    test('is English where neither says anything it knows', () => {
        expect(loadingWord(null, ['ja-JP'])).toBe('Loading');
        expect(loadingWord('{broken', [])).toBe('Loading');
    });
});
