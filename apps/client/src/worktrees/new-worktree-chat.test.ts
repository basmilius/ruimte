import { describe, expect, test } from 'bun:test';
import { branchFromTitle, proposedBranch } from './new-worktree-chat';

describe('branchFromTitle', () => {
    test('keeps what a ref takes and falls back to work', () => {
        expect(branchFromTitle('Fix the Login Bug!')).toBe('fix-the-login-bug');
        expect(branchFromTitle('feature/x')).toBe('feature/x');
        expect(branchFromTitle('???')).toBe('work');
    });

    test('leaves out the dots and slashes git refuses', () => {
        expect(branchFromTitle('Fix login...')).toBe('fix-login');
        expect(branchFromTitle('Docs/')).toBe('docs');
        expect(branchFromTitle('.env cleanup')).toBe('env-cleanup');
        expect(branchFromTitle('v1..v2')).toBe('v1.v2');
        expect(branchFromTitle('docs//.github')).toBe('docs/github');
        expect(branchFromTitle('bun.lock')).toBe('bun-lock');
    });
});

describe('proposedBranch', () => {
    test('skips a name that is taken', () => {
        const values = [0, 0.5];
        expect(proposedBranch(['chat-0000'], () => values.shift() ?? 0)).toBe('chat-i000');
    });
});
