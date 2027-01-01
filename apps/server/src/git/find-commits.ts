import type { GitFoundCommit } from '@ruimte/contracts';
import { cachedRepos } from './repo-cache.ts';
import { READ_ONLY_GIT, READ_TIMEOUT_MS, runGit, toplevel } from './run.ts';

// A partial clone would ask its remote for an object it lacks, and a chat full of hashes asks for many.
const LOCAL_GIT = { ...READ_ONLY_GIT, GIT_NO_LAZY_FETCH: '1' };

/* The commits of one checkout among `asked`, by what was asked. A short hash that fits more than one object is left out. */
async function commitsIn(cwd: string, asked: readonly string[]): Promise<Map<string, GitFoundCommit>> {
    const options = { env: LOCAL_GIT, timeoutMs: READ_TIMEOUT_MS };
    const checked = await runGit(['cat-file', '--batch-check=%(objectname)'], cwd, {
        ...options,
        stdin: asked.map((hash) => `${hash}^{commit}\n`).join('')
    });
    const answers = checked.stdout.split('\n');
    const full = new Map(
        asked.flatMap((hash, i): [string, string][] => {
            const answer = answers[i] ?? '';

            // Anything else than a bare name says it is missing or ambiguous.
            return /^[0-9a-f]{40,64}$/.test(answer) ? [[hash, answer]] : [];
        })
    );

    if (full.size === 0) {
        return new Map();
    }

    const shown = await runGit(['show', '-s', '--no-show-signature', '--format=%H%x00%s', ...new Set(full.values())], cwd, options);
    const subjects = new Map(
        shown.stdout
            .split('\n')
            .filter((line) => line !== '')
            .map((line) => line.split('\0') as [string, string])
    );

    return new Map([...full].map(([hash, sha]) => [hash, { hash, sha, subject: subjects.get(sha) ?? '', cwd }]));
}

/*
 * Which of these hashes name a commit in the checkout an agent works in, or else in another repository of its project.
 * It reads what is on this disk alone and never a remote.
 */
export async function findCommits(cwd: string, folder: string | undefined, hashes: readonly string[]): Promise<GitFoundCommit[]> {
    const own = await toplevel(cwd).catch(() => null);
    const repos = folder === undefined ? [] : (await cachedRepos(folder)).repos.map((repo) => repo.path);
    const found = new Map<string, GitFoundCommit>();

    for (const checkout of new Set([...(own === null ? [] : [own]), ...repos])) {
        const open = hashes.filter((hash) => !found.has(hash));

        if (open.length === 0) {
            break;
        }

        for (const [hash, commit] of await commitsIn(checkout, open)) {
            found.set(hash, commit);
        }
    }

    return [...found.values()];
}
