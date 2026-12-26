import type { GitConflictResult } from '@ruimte/contracts';

/* What the machine answers for one unmerged text file whose second line both sides changed. */
export function conflictAnswer(patch: Partial<GitConflictResult> = {}): GitConflictResult {
    return {
        path: 'file.txt',
        kind: 'text',
        base: 'one\ntwo\nthree\n',
        ours: 'one\nour two\nthree\n',
        theirs: 'one\ntheir two\nthree\n',
        hash: 'abc',
        ...patch
    };
}
