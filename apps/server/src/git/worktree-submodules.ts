import { lstat, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileExists } from '@adecore/utils/fs';
import { git, GitError, gitOrThrow, READ_ONLY_GIT, runGit } from './run.ts';

/*
 * Git may only clone and fetch over the local file protocol here, so a submodule commit the checkout it comes from
 * lacks fails instead of reaching the network.
 */
const LOCAL_ONLY_ENV = { GIT_ALLOW_PROTOCOL: 'file' };

/* The name `.gitmodules` gives each submodule path, which is what its configuration is keyed on. */
async function submoduleNames(checkout: string): Promise<Map<string, string>> {
    const output = (await git(['config', '--file', '.gitmodules', '--get-regexp', '^submodule\\..*\\.path$'], checkout)) ?? '';
    const names = new Map<string, string>();

    for (const line of output.split('\n')) {
        const match = /^submodule\.(.+)\.path (.+)$/.exec(line.trim());

        if (match?.[1] !== undefined && match[2] !== undefined) {
            names.set(match[2], match[1]);
        }
    }

    return names;
}

/*
 * Where a submodule of a worktree pushes: where the same submodule of the checkout it came from pushes, else the
 * URL `.gitmodules` names when that is no relative path. Never the checkout it was cloned from.
 */
async function pushUrlOf(from: string, worktree: string, name: string): Promise<string | null> {
    const own = (await git(['remote', 'get-url', 'origin'], from))?.trim();

    if (own) {
        return own;
    }

    const declared = (await git(['config', '--file', '.gitmodules', `submodule.${name}.url`], worktree))?.trim();

    return declared && !declared.startsWith('.') ? declared : null;
}

/*
 * Initializes the submodules of a new worktree, however deep they nest, from the same submodules of the checkout it was
 * made from: a local clone with hardlinked objects, never a fetch over the network. Each submodule then pushes where the
 * checkout's own does and is on the worktree's branch, so a commit in it lands on a branch. Answers the paths, relative to
 * the worktree, of the submodules it left empty, ones the checkout never initialized or ones it could not clone, and of
 * the ones it cloned but could not put on that branch or point at that push address.
 */
export async function initSubmodules(from: string, worktree: string, branch: string, prefix = ''): Promise<string[]> {
    const skipped: string[] = [];

    if (!(await fileExists(join(worktree, '.gitmodules')))) {
        return skipped;
    }

    for (const [path, name] of await submoduleNames(worktree)) {
        const source = join(from, path);
        const target = join(worktree, path);

        if (!(await fileExists(join(source, '.git')))) {
            skipped.push(`${prefix}${path}`);
            continue;
        }

        const cloned = await runGit(['-c', `submodule.${name}.url=${source}`, 'submodule', 'update', '--init', '--', path], worktree, {
            env: LOCAL_ONLY_ENV
        });

        if (cloned.code !== 0) {
            skipped.push(`${prefix}${path}`);
            continue;
        }

        const url = await pushUrlOf(source, worktree, name);
        const remote = await runGit(url === null ? ['remote', 'remove', 'origin'] : ['remote', 'set-url', 'origin', url], target);
        const branched = await runGit(['checkout', '--quiet', '-B', branch], target);

        if (remote.code !== 0 || branched.code !== 0) {
            skipped.push(`${prefix}${path}`);
        }

        skipped.push(...(await initSubmodules(source, target, branch, `${prefix}${path}/`)));
    }

    return skipped;
}

/* The paths of the submodule commits in the index of a checkout, one in conflict once although it has an entry for each side. */
function submodulePathsIn(staged: string): Set<string> {
    return new Set(staged.split('\0').flatMap((line) => (line.startsWith('160000 ') ? [line.slice(line.indexOf('\t') + 1)] : [])));
}

/* Whether a submodule path holds a checkout. Never through a symlink, which may lead to files outside the worktree that must not go with it. */
async function holdsCheckout(checkout: string, path: string): Promise<boolean> {
    let current = checkout;

    for (const part of path.split('/')) {
        current = join(current, part);
        const entry = await lstat(current).catch(() => null);

        if (entry === null || !entry.isDirectory()) {
            return false;
        }
    }

    return await fileExists(join(current, '.git'));
}

/*
 * The paths of the initialized submodules of a checkout, however deep they nest, relative to it. Not `submodule status`,
 * which stops at the first submodule commit in the index that `.gitmodules` does not name.
 */
export async function initializedSubmodules(checkout: string): Promise<string[]> {
    if (!(await fileExists(join(checkout, '.gitmodules')))) {
        return [];
    }

    const names = await submoduleNames(checkout);
    const found: string[] = [];

    for (const path of submodulePathsIn((await git(['ls-files', '--stage', '-z'], checkout)) ?? '')) {
        if (names.has(path) && (await holdsCheckout(checkout, path))) {
            found.push(path, ...(await initializedSubmodules(join(checkout, path))).map((inner) => `${path}/${inner}`));
        }
    }

    return found;
}

/*
 * The same with every submodule that holds a checkout, also one `.gitmodules` no longer names: its commits go with the
 * worktree too. A checkout git cannot list throws, since an empty answer would say there is nothing to lose.
 */
async function populatedSubmodules(checkout: string): Promise<string[]> {
    const found: string[] = [];

    for (const path of submodulePathsIn(await gitOrThrow(['ls-files', '--stage', '-z'], checkout))) {
        if (await holdsCheckout(checkout, path)) {
            found.push(path, ...(await populatedSubmodules(join(checkout, path))).map((inner) => `${path}/${inner}`));
        }
    }

    return found;
}

/* The paths no other path in the list holds. */
function outermost(paths: readonly string[]): string[] {
    return paths.filter((path) => !paths.some((other) => other !== path && path.startsWith(`${other}/`)));
}

/*
 * How many commits in the submodules of a worktree no remote has, nor the same submodule of one of the other checkouts.
 * They go with the worktree, since its submodules are clones of their own, and no status of the worktree names one that
 * sits on another branch, in a stash, or behind a pointer the worktree already committed.
 */
export async function countOwnSubmoduleCommits(worktree: string, others: readonly string[]): Promise<number> {
    let count = 0;

    for (const path of await populatedSubmodules(worktree)) {
        const listed = await gitOrThrow(['rev-list', '--all', '--not', '--remotes'], join(worktree, path));
        let own = listed.split('\n').filter((commit) => commit !== '');

        for (const other of others) {
            if (own.length === 0) {
                break;
            }

            // A symlink there may lead back to this very submodule, which would then count as its own copy.
            if (!(await holdsCheckout(other, path))) {
                continue;
            }

            const checked = await runGit(['cat-file', '--batch-check'], join(other, path), { stdin: `${own.join('\n')}\n` });

            if (checked.code === 0) {
                own = checked.stdout.split('\n').flatMap((line) => (line.endsWith(' missing') ? [line.slice(0, -' missing'.length)] : []));
            }
        }

        count += own.length;
    }

    return count;
}

/*
 * Empties the submodules of a worktree about to be removed, which git refuses to remove while they hold a checkout.
 * Not `submodule deinit`: that unsets the submodule in the configuration the worktree shares with the main checkout.
 * Without force a worktree that holds changes keeps its submodules, and the answer is false.
 */
export async function clearSubmodules(worktree: string, force: boolean): Promise<boolean> {
    const paths = await populatedSubmodules(worktree);

    if (paths.length === 0) {
        return true;
    }

    // The check `git worktree remove` does itself, which comes too late once the submodules are empty.
    if (!force && (await gitOrThrow(['status', '--porcelain', '-uall', '--ignore-submodules=none'], worktree, READ_ONLY_GIT)) !== '') {
        return false;
    }

    for (const path of outermost(paths)) {
        await rm(join(worktree, path), { recursive: true, force: true });
        await mkdir(join(worktree, path), { recursive: true });
    }

    const gitDir = (await git(['rev-parse', '--absolute-git-dir'], worktree))?.trim();

    if (gitDir) {
        await rm(join(gitDir, 'modules'), { recursive: true, force: true });
    }

    return true;
}

/* Commits what changed inside the submodules of a worktree, the deepest first, so the commit of each holds its pointer. */
export async function commitSubmodules(worktree: string, message: string): Promise<void> {
    const deepestFirst = (await initializedSubmodules(worktree)).sort((left, right) => right.split('/').length - left.split('/').length);

    for (const path of deepestFirst) {
        const submodule = join(worktree, path);

        if (((await git(['status', '--porcelain', '--ignore-submodules=none'], submodule)) ?? '').trim() === '') {
            continue;
        }

        await gitOrThrow(['add', '--all'], submodule);
        await stagePointers(submodule);
        await gitOrThrow(['commit', '--quiet', '--message', message], submodule);
    }
}

/* Stages the submodule pointers of a checkout. `git add --all` passes over one with `ignore = all`, and only its path with force gets it in. */
export async function stagePointers(checkout: string): Promise<void> {
    const paths = outermost(await initializedSubmodules(checkout));

    if (paths.length > 0) {
        await gitOrThrow(['add', '--force', '--', ...paths], checkout);
    }
}

interface Pointer {
    path: string;
    from: string;
    commit: string;
}

const NO_COMMIT = /^0+$/;

/* The submodule pointers that moved between two revisions of a checkout, as path, old and new commit; null when git cannot tell. */
async function changedPointers(checkout: string, range: readonly string[]): Promise<Pointer[] | null> {
    // A person's `submodule.<name>.ignore` would hide the very pointers a merge moves.
    const output = await git(['diff', '--raw', '--no-abbrev', '--no-renames', '--ignore-submodules=none', '-z', ...range], checkout);

    if (output === null) {
        return null;
    }

    const parts = output.split('\0');
    const pointers: Pointer[] = [];

    for (let i = 0; i + 1 < parts.length; i += 2) {
        const [, mode, from, commit] = (parts[i] ?? '').split(' ');
        const path = parts[i + 1];

        if (mode === '160000' && from !== undefined && commit !== undefined && path !== undefined) {
            pointers.push({ path, from, commit });
        }
    }

    return pointers;
}

/*
 * Before a merge moves a submodule pointer, its commit goes from the worktree's submodule into the target checkout's,
 * under `refs/ruimte/worktrees/<branch>`, offline, and so does each pointer that commit moved in a submodule of its own.
 * The target's submodules stay where they are; only the pointer moves. A commit that cannot be carried fails the merge
 * before it starts, since the person's checkout would point at a commit it lacks.
 */
export async function carrySubmoduleCommits(main: string, worktree: string, target: string, into: string, branch: string): Promise<void> {
    const pointers = await changedPointers(main, [`refs/heads/${into}...refs/heads/${branch}`]);

    if (pointers !== null) {
        await carryPointers(worktree, target, pointers, branch, '');
    } else if ((await initializedSubmodules(target)).length > 0) {
        // Git cannot tell for branches without a common ancestor, which a rebase still merges, so it only refuses where a pointer matters.
        throw new GitError('git-failed', `What ${branch} changed in the submodules could not be read, so nothing was merged.`);
    }
}

async function carryPointers(worktree: string, target: string, pointers: readonly Pointer[], branch: string, prefix: string): Promise<void> {
    for (const { path, from, commit } of pointers) {
        const source = join(worktree, path);
        const destination = join(target, path);
        const label = `${prefix}${path}`;

        // A submodule the target never initialized has no checkout to miss the commit in.
        if (!(await fileExists(join(destination, '.git')))) {
            continue;
        }

        const sourced = await fileExists(join(source, '.git'));

        if (sourced) {
            await runGit(['fetch', '--quiet', '--no-tags', source, `+${commit}:refs/ruimte/worktrees/${branch}`], destination, {
                env: LOCAL_ONLY_ENV
            });
        }

        if ((await runGit(['cat-file', '-e', `${commit}^{commit}`], destination)).code !== 0) {
            throw new GitError(
                'git-failed',
                `The submodule ${label} on ${branch} points at a commit its worktree could not hand to ${target}, so nothing was merged.`
            );
        }

        if (!sourced || NO_COMMIT.test(from)) {
            continue;
        }

        const nested = await changedPointers(source, [from, commit]);

        if (nested === null) {
            throw new GitError('git-failed', `What ${branch} changed in the submodule ${label} could not be read, so nothing was merged.`);
        }

        await carryPointers(source, destination, nested, branch, `${label}/`);
    }
}
