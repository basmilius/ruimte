import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import type { GitDiscardResult } from '@ruimte/contracts';
import { stagedRenames } from './diff.ts';
import { git, gitOrThrow, toplevel, verifyRev } from './run.ts';

// Paths come from a status of ours, so they mean themselves and never a glob git would expand.
function literal(paths: readonly string[]): string[] {
    return paths.map((path) => `:(literal)${path}`);
}

/* Where the staged renames among these paths came from. The index holds each as a deletion that no row of the panel names. */
async function oldPaths(top: string, paths: readonly string[]): Promise<string[]> {
    const renames = await stagedRenames(top);

    return paths.flatMap((path) => renames.get(path) ?? []);
}

/* Only the paths where nothing stands: what stands at the old path of a rename is a file of its own, which nobody asked to discard. */
async function vacant(top: string, paths: readonly string[]): Promise<string[]> {
    const standing = await Promise.all(
        paths.map((path) =>
            lstat(join(top, path)).then(
                () => true,
                () => false
            )
        )
    );

    return paths.filter((_path, i) => !standing[i]);
}

/* The moment a stash of ours was made, in a form a stash message and a ref both take. */
export function stashStamp(at: Date = new Date()): string {
    return at.toISOString().replace(/[:.]/g, '-').replace(/Z$/, '');
}

/* Puts the paths in the index, deletions included: `git add` records a file that is gone. */
export async function stagePaths(cwd: string, paths: readonly string[]): Promise<void> {
    const top = await toplevel(cwd);
    await gitOrThrow(['add', '--', ...literal(paths)], top);
}

export async function unstagePaths(cwd: string, paths: readonly string[]): Promise<void> {
    const top = await toplevel(cwd);
    // A repository without a commit has no HEAD to restore from, so the index is emptied instead.
    const born = await verifyRev('HEAD', top);
    const both = literal([...(await oldPaths(top, paths)), ...paths]);
    await gitOrThrow(born !== null ? ['restore', '--staged', '--', ...both] : ['rm', '--cached', '-r', '--', ...both], top);
}

/*
 * Throwing work away, without throwing it away: the paths go into a stash of their own first, so
 * `git stash pop` is the way back for as long as the person wants it. `stash push` is what resets
 * the working tree here, index and all, which is why nothing else has to run after it. Git writes
 * no stash at all when the paths hold nothing to save, and that answers null.
 */
export async function discardPaths(cwd: string, paths: readonly string[]): Promise<GitDiscardResult> {
    const top = await toplevel(cwd);
    // A stash that says where it came from, so `git stash list` reads as a list of undos.
    const name = `ruimte-discard-${stashStamp()}`;
    const old = await oldPaths(top, paths);

    if (old.length > 0) {
        // A stash refuses a path that is in neither the index nor the working tree.
        await gitOrThrow(['restore', '--staged', '--', ...literal(old)], top);
    }

    await gitOrThrow(['stash', 'push', '--include-untracked', '--message', name, '--', ...literal([...(await vacant(top, old)), ...paths])], top);
    const latest = (await git(['stash', 'list', '--format=%gs', '-1'], top))?.trim() ?? '';
    return { stash: latest.includes(name) ? name : null };
}
