import { describe, expect, test } from 'bun:test';
import { parseOpenAiLivePreferences } from './preferences.ts';

describe('parseOpenAiLivePreferences', () => {
    test('keeps the domains a page names, drops one this build does not know, and refuses a list that is no list', () => {
        expect(parseOpenAiLivePreferences({ language: 'nl', voice: 'marin', domains: ['workspace', 'future', 'developer'] })).toEqual({
            language: 'nl',
            voice: 'marin',
            domains: ['workspace', 'developer']
        });
        expect(parseOpenAiLivePreferences({ language: 'nl', voice: 'marin', domains: 'developer' })).toBeNull();
    });

    test('refuses a speech eagerness OpenAI does not know', () => {
        expect(parseOpenAiLivePreferences({ language: 'nl', voice: 'marin', speechEagerness: 'auto' })).toBeNull();
    });

    test('drops a key the page was never meant to send', () => {
        expect(parseOpenAiLivePreferences({ language: 'nl', voice: 'marin', key: 'sk-x' })).toEqual({ language: 'nl', voice: 'marin' });
    });
});
