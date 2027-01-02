import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import type { GitDiscardResult } from '@ruimte/contracts';
import { conflictedFiles } from './conflict.ts';
import { stagedRenames } from './diff.ts';
import { git, GitError, gitOrThrow, toplevel, verifyRev } from './run.ts';

// Paths come from a status of ours, so they mean themselves and never a glob git would expand.
export function literal(paths: readonly string[]): string[] {
    return paths.map((path) => `:(literal)${path}`);
}

/* Where the staged renames among these paths came from. The index holds each as a deletion that no row of the panel names. */
async function oldPaths(top: string, paths: readonly string[]): Promise<string[]> {
    const renames = await stagedRenames(top);

    return paths.flatMap((path) => renames.get(path) ?? []);
}

async function stagedDeletions(top: string, paths: readonly string[]): Promise<string[]> {
    const output = await git(['diff', '--cached', '--name-only', '--diff-filter=D', '-z'], top);
    const deleted = new Set((output ?? '').split('\0'));

    return paths.filter((path) => deleted.has(path));
}

/* A discard keeps its copy in a stash, and git writes none in these two states. */
async function refuseWithoutStash(top: string): Promise<void> {
    if ((await verifyRev('HEAD', top)) === null) {
        throw new GitError(
            'git-failed',
            'Git cannot keep a copy of what you discard before the first commit, so commit something first or delete the file yourself.'
        );
    }

    if ((await conflictedFiles(top)).length > 0) {
        throw new GitError(
            'merge-conflict',
            'Git cannot keep a copy of what you discard while files are in conflict, so resolve the conflicts or abort first.'
        );
    }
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

/* Puts the paths in the index, deletions included: `git add` records a file that is gone. `except` are pathspecs a folder among them leaves out. */
export async function stagePaths(cwd: string, paths: readonly string[], except: readonly string[] = []): Promise<void> {
    const top = await toplevel(cwd);
    await gitOrThrow(['add', '--', ...literal(paths), ...except], top);
}

/* Takes the paths out of the index. `mayTouch` holds back the old path of a staged rename, which the caller never named. */
export async function unstagePaths(
    cwd: string,
    paths: readonly string[],
    except: readonly string[] = [],
    mayTouch: (oldPath: string) => boolean = () => true
): Promise<void> {
    const top = await toplevel(cwd);
    // A repository without a commit has no HEAD to restore from, so the index is emptied instead.
    const born = await verifyRev('HEAD', top);
    const named = [...literal([...(await oldPaths(top, paths)).filter(mayTouch), ...paths]), ...except];
    await gitOrThrow(born !== null ? ['restore', '--staged', '--', ...named] : ['rm', '--cached', '-r', '--', ...named], top);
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

    await refuseWithoutStash(top);

    const old = await oldPaths(top, paths);
    const gone = [...old, ...(await stagedDeletions(top, paths))];

    if (gone.length > 0) {
        // A stash refuses a path that is in neither the index nor the working tree.
        await gitOrThrow(['restore', '--staged', '--', ...literal(gone)], top);
    }

    await gitOrThrow(['stash', 'push', '--include-untracked', '--message', name, '--', ...literal([...(await vacant(top, old)), ...paths])], top);
    const latest = (await git(['stash', 'list', '--format=%gs', '-1'], top))?.trim() ?? '';
    return { stash: latest.includes(name) ? name : null };
}
