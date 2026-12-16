import { describe, expect, test } from 'bun:test';
import { languageNameOf, lineEndingOf } from './status-bar-model';

describe('status bar words', () => {
    test('names a language, and nothing for plain text', () => {
        expect(languageNameOf('typescript')).toBe('TypeScript');
        expect(languageNameOf('lua')).toBe('Lua');
        expect(languageNameOf('text')).toBeNull();
        expect(languageNameOf(undefined)).toBeNull();
    });

    test('reads the line ending off the first line break', () => {
        expect(lineEndingOf('a\r\nb\nc')).toBe('CRLF');
        expect(lineEndingOf('a\nb\r\n')).toBe('LF');
        expect(lineEndingOf('a\rb')).toBe('CR');
        expect(lineEndingOf('one line')).toBe('LF');
    });
});
