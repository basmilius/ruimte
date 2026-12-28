import { describe, expect, test } from 'bun:test';
import { rankFiles } from './search.ts';

function ranked(files: string[], query: string, ignored: string[] = []): string[] {
    return [...rankFiles(files, query, ignored)].map(({ path }) => path);
}

describe('rankFiles', () => {
    test('needs every character in order and ignores case', () => {
        expect(ranked(['src/chat/Composer.ts'], 'cmp')).toEqual(['src/chat/Composer.ts']);
        expect(ranked(['src/chat/composer.ts'], 'pmc')).toEqual([]);
    });

    test('finds a decomposed file name from a composed query and the other way around', () => {
        const decomposed = 'notes/café.md';
        const composedPath = 'notes/café.md';

        expect(ranked([decomposed], 'café')).toEqual([decomposed]);
        expect(ranked([composedPath], 'café')).toEqual([composedPath]);
        expect(ranked([decomposed], 'CAFÉ')).toEqual([decomposed]);
        expect(ranked([decomposed], 'cafe')).toEqual([decomposed]);
    });

    test('prefers the file name over a directory hit and a prefix over a scattered match', () => {
        expect(ranked(['chat/x.ts', 'src/chat.ts', 'src/changes/hat.ts'], 'chat')).toEqual(['src/chat.ts', 'chat/x.ts', 'src/changes/hat.ts']);
    });

    test('matches words apart on their own and in any order', () => {
        const path = 'app-alpha/src/greeting.ts';
        expect(ranked([path], 'alpha greeting')).toEqual([path]);
        expect(ranked([path], 'greeting  alpha')).toEqual([path]);
        expect(ranked([path], 'alpha farewell')).toEqual([]);
        expect(ranked([path], ' greeting ')).toEqual([path]);
    });

    test('still prefers the file name for a word of a query with several', () => {
        const files = ['app-alpha/greeting/notes.ts', 'app-alpha/src/greeting.ts', 'app-alpha/src/farewell.ts'];
        expect(ranked(files, 'alpha greeting')).toEqual(['app-alpha/src/greeting.ts', 'app-alpha/greeting/notes.ts']);
    });

    test('breaks ties on length', () => {
        expect(ranked(['b/index.ts', 'index.ts', 'a/index.ts'], '')).toEqual(['index.ts', 'a/index.ts', 'b/index.ts']);
    });

    test('keeps tracked files ahead of ignored ties and returns every match in order', () => {
        const files = ['file-h.ts', 'file-c.ts', 'file-f.ts', 'file-a.ts', 'file-g.ts', 'file-d.ts', 'file-b.ts', 'file-e.ts'];
        const ignored = ['file-2.ts', 'file-0.ts', 'file-1.ts'];
        const ordered = [
            'file-a.ts',
            'file-b.ts',
            'file-c.ts',
            'file-d.ts',
            'file-e.ts',
            'file-f.ts',
            'file-g.ts',
            'file-h.ts',
            'file-0.ts',
            'file-1.ts',
            'file-2.ts'
        ];
        expect(ranked(files, 'file', ignored)).toEqual(ordered);
    });
});
