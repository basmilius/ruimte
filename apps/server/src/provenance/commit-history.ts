import { FIELD, git, runGit } from '../git/run.ts';

/* A move of HEAD longer than this is history that came in, not the work of one turn or worktree. */
const MAX_LISTED = 500;

export interface HistoryCommit {
    hash: string;
    parents: string[];
    /* What a rebase leaves alone, so a commit is known again under its new hash. */
    identity: string;
}

/* The commits `to` has and `from` does not, newest first. None when either is gone. */
export async function commitsBetween(root: string, from: string | undefined, to: string): Promise<HistoryCommit[]> {
    const range = from === undefined ? to : `${from}..${to}`;
    const listed = await git(['log', '-z', `--max-count=${MAX_LISTED}`, '--format=%H%x1f%P%x1f%at%x1f%ae%x1f%s', range, '--'], root);

    return (listed ?? '')
        .split('\0')
        .filter((record) => record !== '')
        .map((record) => {
            const [hash = '', parents = '', ...identity] = record.split(FIELD);

            return { hash, parents: parents.split(' ').filter((parent) => parent !== ''), identity: identity.join(FIELD) };
        });
}

/* The files a commit changed over its first parent, relative to the repository. */
export async function filesOfCommit(root: string, hash: string): Promise<string[]> {
    const listed = await git(['log', '--max-count=1', '--first-parent', '-m', '--root', '--no-renames', '--format=', '--name-only', '-z', hash, '--'], root);

    return names(listed);
}

/* What the next commit holds, and which of it was changed again after it was staged. */
export async function stagedFiles(root: string, all: boolean): Promise<{ files: string[]; loose: Set<string> }> {
    const [staged, changed] = await Promise.all([
        git(['diff', '--cached', '--no-renames', '--name-only', '-z'], root),
        git(['ls-files', '--modified', ...(all ? ['--others', '--exclude-standard'] : []), '-z'], root)
    ]);

    return all ? { files: [...new Set([...names(staged), ...names(changed)])], loose: new Set() } : { files: names(staged), loose: new Set(names(changed)) };
}

export interface MadeCommit {
    /* Epoch seconds, as git counts. */
    at: number;
    /* Whether it replaced the commit before it. */
    amended: boolean;
}

const MADE = /^(commit|cherry-pick|revert|am)\b|^rebase.*\((pick|squash|fixup|reword|edit|continue)\)|Merge made by/;

/*
 * The commits that were made in this checkout since a moment, from its own reflog, which tells them from the ones a pull,
 * a fast-forward or a switch of branch brought in.
 */
export async function madeSince(root: string, since: number): Promise<Map<string, MadeCommit>> {
    const made = new Map<string, MadeCommit>();
    const listed = await runGit(['reflog', 'show', '-z', `--max-count=${MAX_LISTED}`, '--date=unix', '--format=%H%x1f%gd%x1f%gs', 'HEAD', '--'], root);

    if (listed.code !== 0) {
        return made;
    }

    for (const record of listed.stdout.split('\0')) {
        const [hash = '', selector = '', ...message] = record.split(FIELD);
        const at = Number(/@\{(\d+)\}$/.exec(selector)?.[1] ?? NaN);
        const action = message.join(FIELD);

        if (at >= since && MADE.test(action) && !made.has(hash)) {
            made.set(hash, { at, amended: action.startsWith('commit (amend)') });
        }
    }

    return made;
}

function names(listed: string | null): string[] {
    return (listed ?? '').split('\0').filter((name) => name !== '');
}
