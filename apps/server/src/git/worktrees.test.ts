import { describe, expect, test } from 'bun:test';
import { countStatus, freeBranch } from './worktrees.ts';

describe('countStatus', () => {
    test('a rename is one change and its old path is not read as an entry of its own', () => {
        const output = [
            '1 .M N... 100644 100644 100644 a b README.md',
            '2 R. N... 100644 100644 100644 a b R100 new.md',
            '? looks-untracked.md',
            '? notes.md',
            'u UU N... 1 2 3 4 a b c x.md',
            '! build/out.js',
            ''
        ].join('\0');
        expect(countStatus(output)).toEqual({ changed: 3, untracked: 1 });
    });
});

describe('freeBranch', () => {
    test('a name with branches below it as a folder is taken, so git never refuses to lock the ref', () => {
        expect(freeBranch('fix', new Set(['fix/lexer']))).toBe('fix-2');
    });

    test('a name below a taken branch loses its slashes, since no suffix gets it out from under that branch', () => {
        expect(freeBranch('fix/lexer', new Set(['fix']))).toBe('fix-lexer');
        expect(freeBranch('fix/lexer', new Set(['fix', 'fix-lexer']))).toBe('fix-lexer-2');
    });

    test('a name that differs from a branch only in its capitals is taken, since a disk may not tell them apart', () => {
        expect(freeBranch('fix', new Set(['Fix']))).toBe('fix-2');
        expect(freeBranch('fix/lexer', new Set(['Fix']))).toBe('fix-lexer');
    });

    test('a name beside a branch that only shares its start is free', () => {
        expect(freeBranch('fix', new Set(['fixes', 'fix-old/a']))).toBe('fix');
    });
});
