import type { GitComparePage, GitCommit, GitLogResult } from '@ruimte/contracts';
import { FIELD, GitError, git, leavingOut, toplevel, verifyRev } from './run.ts';

const DEFAULT_LIMIT = 30;

const LOG_FORMAT = ['%H', '%h', '%an', '%at', '%ct', '%ae', '%D', '%s'].join(FIELD);

/*
 * `log -z --format=...` writes one NUL terminated record per commit. A subject may hold the character
 * that separates the fields, so it comes last and is joined back. `%D` is the names pointing at the
 * commit, comma separated, with the arrow of `HEAD -> main` written out and, under `--decorate=full`,
 * the `refs/` prefix that tells a remote-tracking branch from a local one with a slash in its name.
 */
export function parseLog(output: string): GitCommit[] {
    const commits: GitCommit[] = [];
    for (const record of output.split('\0')) {
        if (record === '') {
            continue;
        }
        const [hash = '', shortHash = '', author = '', at = '', committedAt = '', authorEmail = '', decoration = '', ...rest] = record.split(FIELD);
        if (hash === '') {
            continue;
        }
        const refs: string[] = [];
        const remoteRefs: string[] = [];
        for (const entry of decoration.split(', ')) {
            const full = entry.replace('HEAD -> ', '').replace('tag: ', '').trim();
            if (full === '') {
                continue;
            }
            const remote = full.startsWith('refs/remotes/');
            const name = full.replace(/^refs\/(heads|remotes|tags)\//, '');
            refs.push(name);
            if (remote) {
                remoteRefs.push(name);
            }
        }
        commits.push({
            hash,
            shortHash,
            author,
            at: Number.parseInt(at, 10) || 0,
            committedAt: Number.parseInt(committedAt, 10) || 0,
            refs,
            subject: rest.join(FIELD),
            authorEmail,
            remoteRefs
        });
    }
    return commits;
}

// How many commits were handed out, and the commit HEAD was on for the first of them.
const CURSOR = /^(\d+):([0-9a-f]{40,64})$/;

/*
 * A page of the commit log of the checkout's own HEAD. The cursor holds the commit the first page started
 * from, so a commit, an amend or a reset while the log is open repeats no row and skips none.
 */
export async function readLog(cwd: string, limit: number = DEFAULT_LIMIT, cursor?: string, withBody = false): Promise<GitLogResult> {
    const top = await toplevel(cwd);
    const [, count = '0', from = 'HEAD'] = CURSOR.exec(cursor ?? '') ?? [];
    const skip = Number.parseInt(count, 10);
    // One more than asked for, which is how the answer knows whether there is another page.
    const output = await git(['log', '-z', '--decorate=full', `--format=${LOG_FORMAT}`, `--max-count=${limit + 1}`, `--skip=${skip}`, from], top);
    if (output === null) {
        if ((await verifyRev('HEAD', top)) !== null) {
            throw new GitError('git-failed', 'Could not read the commit log.');
        }

        // A repository without a commit has no HEAD to walk, which is an empty log and not a failure.
        return { commits: [], cursor: null };
    }
    const commits = parseLog(output);
    const page = commits.slice(0, limit);
    const start = from === 'HEAD' ? page[0]?.hash : from;
    return {
        commits: withBody && page.length > 0 ? await withBodies(top, page) : page,
        cursor: commits.length > page.length ? `${skip + page.length}:${start}` : null
    };
}

/* Read apart from the log's own format, since a body and a subject may both hold the character that separates its fields. */
async function withBodies(top: string, commits: readonly GitCommit[]): Promise<GitCommit[]> {
    const output = await git(['log', '-z', '--no-walk=unsorted', '--format=%b', ...commits.map((commit) => commit.hash)], top);

    if (output === null) {
        throw new GitError('git-failed', 'Could not read the messages of the commits.');
    }

    const bodies = output.split('\0');

    return commits.map((commit, i) => ({ ...commit, body: bodies[i]!.trimEnd() }));
}

/* One commit as the log row that names it, for the tab a diff of that commit opens in. */
export async function readCommit(top: string, hash: string): Promise<GitCommit | null> {
    const output = await git(['log', '-z', '--decorate=full', `--format=${LOG_FORMAT}`, '--max-count=1', hash], top);
    return output === null ? null : (parseLog(output)[0] ?? null);
}

/*
 * A page of the commits `included` has and `excluded` does not, newest first. Both are commit ids pinned
 * beforehand, so a branch may move while the pages are read.
 */
export async function readRangeLog(top: string, excluded: string, included: string, skip: number, limit: number): Promise<GitComparePage> {
    const output = await git(
        ['log', '-z', '--decorate=full', `--format=${LOG_FORMAT}`, `--max-count=${limit + 1}`, `--skip=${skip}`, `${excluded}..${included}`, '--'],
        top
    );

    if (output === null) {
        throw new GitError('git-failed', 'Could not read the commits of the comparison.');
    }

    const commits = parseLog(output);
    const page = commits.slice(0, limit);

    return { commits: page, next: commits.length > page.length ? skip + page.length : null };
}

export interface HistoryRef {
    name: string;
    kind: 'local' | 'remote' | 'tag';
}

/* A commit with everything it says and what each name on it is, which a row of the log leaves out. */
export interface HistoryCommit {
    hash: string;
    shortHash: string;
    author: string;
    at: number;
    subject: string;
    body: string;
    refs: HistoryRef[];
}

export interface History {
    commits: HistoryCommit[];
    truncated: boolean;
}

const HISTORY_FORMAT = ['%H', '%h', '%an', '%at', '%D', '%s', '%b'].join(FIELD);
const REF_KINDS: readonly (readonly [string, HistoryRef['kind']])[] = [
    ['refs/heads/', 'local'],
    ['refs/remotes/', 'remote'],
    ['refs/tags/', 'tag']
];

/* The names on a commit. `HEAD` of the checkout or of a remote only points at one of the others. */
function historyRefs(decoration: string): HistoryRef[] {
    return decoration.split(', ').flatMap((entry) => {
        const full = entry.replace('HEAD -> ', '').replace('tag: ', '').trim();
        const found = REF_KINDS.find(([prefix]) => full.startsWith(prefix));

        return found === undefined || full.endsWith('/HEAD') ? [] : [{ name: full.slice(found[0].length), kind: found[1] }];
    });
}

/*
 * The newest commits `range` names, only those that touched `path` when there is one. A repository without a commit has no
 * HEAD to walk, which is an empty history and not a failure.
 */
export async function readHistory(top: string, range: string, limit: number, path?: string): Promise<History> {
    if (range === 'HEAD' && (await verifyRev('HEAD', top)) === null) {
        return { commits: [], truncated: false };
    }

    const under = path === undefined ? ['--'] : leavingOut([], [`:(literal)${path}`]);
    const output = await git(['log', '-z', '--decorate=full', `--format=${HISTORY_FORMAT}`, `--max-count=${limit + 1}`, range, ...under], top);

    if (output === null) {
        throw new GitError('git-failed', 'Could not read the commits.');
    }

    const commits = output.split('\0').flatMap((record): HistoryCommit[] => {
        const [hash = '', shortHash = '', author = '', at = '', decoration = '', subject = '', ...body] = record.split(FIELD);

        return hash === ''
            ? []
            : [{ hash, shortHash, author, at: Number.parseInt(at, 10) || 0, subject, body: body.join(FIELD).trimEnd(), refs: historyRefs(decoration) }];
    });

    return { commits: commits.slice(0, limit), truncated: commits.length > limit };
}
