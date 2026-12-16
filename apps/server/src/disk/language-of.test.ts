import { describe, expect, test } from 'bun:test';
import { languageOf } from './language-of';

describe('languageOf', () => {
    test('reads every environment file as dotenv', () => {
        for (const name of ['.env', '.env.local', '.env.example', '.env.production.local', '.ENV.Test']) {
            expect(languageOf(name)).toBe('dotenv');
        }
    });

    test('keeps a known extension after an environment prefix', () => {
        expect(languageOf('.env.json')).toBe('json');
    });

    test('leaves a name that only starts with env alone', () => {
        expect(languageOf('.envrc')).toBeUndefined();
        expect(languageOf('environment.ts')).toBe('typescript');
    });
});
