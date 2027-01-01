import type { GitDiffResult, Worktree } from '@ruimte/contracts';

export function worktreeDiffOutput(branch: string, worktree: Pick<Worktree, 'from'>, diff: Pick<GitDiffResult, 'files' | 'truncated'>) {
    return {
        branch,
        from: worktree.from?.branch ?? null,
        truncated: diff.truncated === true,
        files: (diff.files ?? []).map((file) => ({
            path: file.path,
            added: file.added,
            deleted: file.deleted,
            diff: file.diff,
            omitted: file.omitted ?? null
        }))
    };
}
