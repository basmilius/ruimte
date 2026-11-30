import { describe, expect, test } from 'bun:test';
import { LANGUAGE_SYSTEM, languageFrom, languageOf } from '@/state/languages';

describe('a stored language', () => {
    test('is kept when this version speaks it, and lands on the system when it is anything else', () => {
        expect(languageFrom('nl')).toBe('nl');
        expect(languageFrom('de')).toBe(LANGUAGE_SYSTEM);
    });
});

test('what the system asks for is read as a language, walking down the list until it finds one we speak, else nothing', () => {
    expect(languageOf(['NL'])).toBe('nl');
    expect(languageOf(['de-DE', 'fr-FR', 'en-GB'])).toBe('en');
    // Half a translation reads worse than none, so a language we do not have is left to the fallback.
    expect(languageOf(['de-DE', 'ja-JP'])).toBeNull();
});
