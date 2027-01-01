import { describe, expect, test } from 'bun:test';
import { reusableWorktree } from './use-worktree-start';

describe('reusableWorktree', () => {
    test('takes the first worktree of the list too, and leaves out detached and missing ones', () => {
        const worktrees = [{ branch: 'issue-12-fix' }, { branch: 'lexer' }, { branch: '(detached)' }, { branch: 'gone', missing: true }];

        expect(['issue-12-fix', 'lexer', '(detached)', 'gone', 'new'].map((branch) => reusableWorktree(worktrees, branch))).toEqual([
            worktrees[0]!,
            worktrees[1]!,
            null,
            null,
            null
        ]);
    });
});
