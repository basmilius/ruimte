import { join } from 'node:path';
import { git, leavingOut, runGit, verifyRev } from './run.ts';

/*
 * Repositories inside this checkout that have no commit yet, relative to its top. Git records a nested
 * repository as the commit it is on, so it refuses the whole add over one that has none.
 */
async function unbornRepositories(top: string, env: Record<string, string>, leftOut: readonly string[]): Promise<string[]> {
    const untracked = (await git(['ls-files', '--others', '--exclude-standard', '-z', ...leavingOut(leftOut)], top, env)) ?? '';
    // Git lists a nested repository as its folder, with a slash behind it, and everything else as a file.
    const nested = untracked
        .split('\0')
        .filter((path) => path.endsWith('/'))
        .map((path) => path.slice(0, -1));
    const heads = await Promise.all(nested.map((path) => verifyRev('HEAD^{commit}', join(top, path))));

    return nested.filter((_path, i) => heads[i] === null);
}

/*
 * Puts what the checkout tracks inside these folders in the index `env` names, and answers the folders where it tracks
 * nothing. Git goes on reading a tracked folder as part of the checkout after someone ran `git init` in it, and an index
 * that does not hold those files yet has no way to tell.
 */
async function withoutTracked(top: string, env: Record<string, string>, folders: readonly string[]): Promise<string[] | null> {
    const listed = await git(['ls-files', '--cached', '--stage', '-z', '--', ...folders.map((path) => `:(literal)${path}`)], top);

    if (listed === null) {
        return null;
    }

    if (listed !== '' && (await runGit(['update-index', '-z', '--index-info'], top, { env, stdin: listed })).code !== 0) {
        return null;
    }

    const tracked = listed.split('\0').map((entry) => entry.slice(entry.indexOf('\t') + 1));

    return folders.filter((folder) => !tracked.some((path) => path.startsWith(`${folder}/`)));
}

/*
 * Adds the whole working tree to the index `env` names. A nested repository without a commit stays out;
 * any other file git cannot add fails the call, so nothing goes missing from the result unnoticed.
 */
export async function addAll(top: string, env: Record<string, string>, leftOut: readonly string[]): Promise<boolean> {
    // Without `--sparse` git refuses a file that was made outside the folders of a sparse checkout.
    const add = ['add', '-A', '--sparse'];

    if ((await git([...add, ...leavingOut(leftOut)], top, env)) !== null) {
        return true;
    }

    const unborn = await unbornRepositories(top, env, leftOut);

    const untracked = unborn.length === 0 ? null : await withoutTracked(top, env, unborn);

    return untracked !== null && (await git([...add, ...leavingOut([...leftOut, ...untracked])], top, env)) !== null;
}
