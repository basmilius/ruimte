import { describe, expect, test } from 'bun:test';
import { reusableBranches } from './use-worktree-start';

describe('reusableBranches', () => {
    test('takes the first worktree of the list too, and leaves out detached and missing ones', () => {
        const branches = reusableBranches([{ branch: 'issue-12-fix' }, { branch: 'lexer' }, { branch: '(detached)' }, { branch: 'gone', missing: true }]);
        expect([...branches]).toEqual(['issue-12-fix', 'lexer']);
    });
});
