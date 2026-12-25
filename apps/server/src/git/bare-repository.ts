import { readdir, readFile } from 'node:fs/promises';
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

const vouchedFor = new Set<string>();

/*
 * Whether a worktree elsewhere belongs to the bare repository at `folder`, which makes it one a person set up: a
 * worktree points back from a file named `.git`, and git never checks out a file of that name.
 */
export async function hasWorktreeOfItsOwn(folder: string): Promise<boolean> {
    if (vouchedFor.has(folder)) {
        return true;
    }

    const entries = join(folder, 'worktrees');

    for (const name of await readdir(entries).catch(() => [])) {
        const entry = join(entries, name);
        const pointer = await namedIn(join(entry, 'gitdir'), /^(.+)$/m);

        if (pointer === null || basename(pointer) !== '.git') {
            continue;
        }

        const back = await namedIn(pointer, /^gitdir: (.+)$/m);
        const real = back === null ? null : await realOrNull(back);

        if (real !== null && real === (await realOrNull(entry))) {
            vouchedFor.add(folder);

            return true;
        }
    }

    return false;
}

/* The path a file of git's names, which may be relative to the folder that file is in. */
async function namedIn(file: string, pattern: RegExp): Promise<string | null> {
    const named = pattern.exec(await readFile(file, 'utf8').catch(() => ''))?.[1]?.trim();

    return named ? resolve(dirname(file), named) : null;
}
