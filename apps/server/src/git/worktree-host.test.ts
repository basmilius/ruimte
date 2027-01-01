import { describe, expect, test } from 'bun:test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { checkCwd } from '../agent-calls/project-paths.ts';
import { tempHomes } from '../temp-home-test-helpers.ts';
import { GitError, type GitErrorCode } from './run.ts';
import { checkoutHost } from './worktree-host.ts';
import type { WorktreeSets } from './worktree-sets.ts';
import type { Worktrees } from './worktrees.ts';

const newHome = tempHomes('ruimte-worktree-host-');

describe('checkoutHost', () => {
    test('a worktree counts only under the worktree folder or as one the daemon made, never one git lists from a planted path', async () => {
        const root = await newHome();
        const project = join(root, 'repo');
        const underRoot = join(root, 'home', 'worktrees', 'repo-1', 'feature');
        const made = join(root, 'chosen', 'repo-1', 'other');
        const planted = join(root, 'elsewhere');
        await Promise.all([project, underRoot, made, planted].map((folder) => mkdir(folder, { recursive: true })));
        const worktrees = {
            root: join(root, 'home', 'worktrees'),
            listedAndMade: async () => ({ listed: [project, underRoot, made, planted], made: [underRoot, made] })
        } as unknown as Worktrees;
        const host = checkoutHost(worktrees, {} as WorktreeSets);

        expect(await host.paths(project)).toEqual([underRoot, made]);
        expect(await checkCwd(project, made, host.paths)).toBe(made);
        await expect(checkCwd(project, planted, host.paths)).rejects.toMatchObject({ code: 'cwd-outside-project' });
    });

    test('only a folder in no repository reads as one, never a git that failed', async () => {
        const failing = (code: GitErrorCode) => {
            const refuse = () => Promise.reject(new GitError(code, 'git said so'));

            return checkoutHost({ branches: refuse, checkoutOf: refuse } as unknown as Worktrees, {} as WorktreeSets);
        };

        expect(await failing('not-a-repo').branches('/work')).toBeNull();
        expect(await failing('not-a-repo').checkoutOf('/work')).toBeNull();
        await expect(failing('git-failed').branches('/work')).rejects.toThrow('git said so');
        await expect(failing('git-failed').checkoutOf('/work')).rejects.toThrow('git said so');
    });
});
