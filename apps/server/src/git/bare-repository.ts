import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { realOrNull } from '../disk/real-path.ts';

/*
 * Every git the daemon starts. A clone may hold a folder laid out as a bare repository, and git would take its
 * configuration, commands to run included, for the person's own. Git before 2.38 does not know the setting.
 */
export const GIT = ['git', '-c', 'safe.bareRepository=explicit'] as const;

/* Whether git ended because of the setting above, whose name it keeps in every language. */
export function refusedAsBare(code: number, stderr: string): boolean {
    return code === 128 && stderr.includes('safe.bareRepository');
}

// What told each trusted folder apart, so another folder that later stands at its path is not trusted with it.
const trusted = new Map<string, string>();

/* Trusts a folder for as long as it is the same one. Only for a folder git itself named or `hasWorktreeOfItsOwn` found. */
export async function trustGitFolder(folder: string): Promise<void> {
    const identity = await identityOf(folder);

    if (identity !== null) {
        trusted.set(folder, identity);
    }
}

export async function isTrustedGitFolder(folder: string): Promise<boolean> {
    const known = trusted.get(folder);

    if (known !== undefined && known === (await identityOf(folder))) {
        return true;
    }

    if (!(await hasWorktreeOfItsOwn(folder))) {
        return false;
    }

    // Removing the last worktree still needs the repository after nothing points at it anymore.
    await trustGitFolder(folder);

    return true;
}

async function identityOf(folder: string): Promise<string | null> {
    const found = await stat(folder).catch(() => null);

    return found === null ? null : `${found.dev}:${found.ino}:${found.birthtimeMs}`;
}

/*
 * Whether a worktree elsewhere belongs to the bare repository at `folder`, which makes it one a person set up: a
 * worktree points back from a file named `.git`, and git never checks out a file of that name. A symlink it does
 * check out, so every path is followed to its end and the entry has to be in the folder itself.
 */
async function hasWorktreeOfItsOwn(folder: string): Promise<boolean> {
    const own = await realOrNull(folder);

    if (own === null) {
        return false;
    }

    const entries = join(own, 'worktrees');

    for (const name of await readdir(entries).catch(() => [])) {
        const entry = join(entries, name);
        const pointer = await namedIn(join(entry, 'gitdir'), /^(.+)$/m);

        if (pointer !== null && basename(pointer) === '.git' && (await namedIn(pointer, /^gitdir: (.+)$/m)) === entry) {
            return true;
        }
    }

    return false;
}

/* Where the path a file of git's names ends up, which may be relative to the folder that file is really in. */
async function namedIn(file: string, pattern: RegExp): Promise<string | null> {
    const named = pattern.exec(await readFile(file, 'utf8').catch(() => ''))?.[1]?.trim();

    return named ? await realOrNull(resolve(dirname(file), named)) : null;
}
