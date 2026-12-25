import { join } from 'node:path';
import { git, leavingOut, verifyRev } from './run.ts';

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

    return unborn.length > 0 && (await git([...add, ...leavingOut([...leftOut, ...unborn])], top, env)) !== null;
}
