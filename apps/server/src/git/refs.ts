import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { GitRef, GitRefCommitResult, GitRefsResult, GitStash } from '@ruimte/contracts';
import { nativePath } from './native-path.ts';
import { FIELD, GitError, git, toplevel, verifyRev } from './run.ts';
import { resolveBase } from './status.ts';

// A branch menu nobody scrolls past this. Counted per kind, so many local branches never push every remote one out.
const MAX_REFS_PER_KIND = 200;

const REF_FORMAT = `%(refname:short)${FIELD}%(committerdate:unix)${FIELD}%(HEAD)${FIELD}%(objectname)${FIELD}%(refname)`;

/* One entry of `git worktree list --porcelain`. */
export interface Listed {
    path: string;
    /* Null on a detached HEAD; `withOperationBranches` fills in the branch a rebase or a bisect left. */
    branch: string | null;
    head: string | null;
    locked: boolean;
    prunable: boolean;
}

/* `worktree list --porcelain` writes a paragraph per checkout, opened by `worktree <path>`. */
export function parseWorktreeList(output: string): Listed[] {
    const entries: Listed[] = [];
    let current: Listed | null = null;
    for (const line of output.split('\n')) {
        if (line.startsWith('worktree ')) {
            current = { path: nativePath(line.slice('worktree '.length)), branch: null, head: null, locked: false, prunable: false };
            entries.push(current);
        } else if (current === null) {
            continue;
        } else if (line.startsWith('HEAD ')) {
            current.head = line.slice('HEAD '.length);
        } else if (line.startsWith('branch ')) {
            current.branch = line.slice('branch '.length).replace(/^refs\/heads\//, '');
        } else if (line === 'locked' || line.startsWith('locked ')) {
            current.locked = true;
        } else if (line === 'prunable' || line.startsWith('prunable ')) {
            current.prunable = true;
        }
    }
    return entries;
}

/* The git folder of a checkout: `.git` itself, or the folder a `gitdir:` line in a `.git` file names. */
async function ownGitDir(checkout: string): Promise<string | null> {
    const dotGit = join(checkout, '.git');
    const pointer = await readFile(dotGit, 'utf8').catch((e: unknown) => (e instanceof Error && 'code' in e && e.code === 'EISDIR' ? '' : null));

    if (pointer === null) {
        return null;
    }

    const named = /^gitdir: (.+)$/m.exec(pointer)?.[1]?.trim();

    return named === undefined ? dotGit : resolve(checkout, named);
}

/*
 * The branch a stopped rebase or a bisect took the checkout off. Git still counts it as that checkout's and refuses
 * it to any other, so a lookup by branch has to find it there.
 */
async function operationBranch(checkout: string): Promise<string | null> {
    const gitDir = await ownGitDir(checkout);

    if (gitDir === null) {
        return null;
    }

    for (const file of ['rebase-merge/head-name', 'rebase-apply/head-name']) {
        const headName = (await readFile(join(gitDir, file), 'utf8').catch(() => '')).trim();

        if (headName.startsWith('refs/heads/')) {
            return headName.slice('refs/heads/'.length);
        }
    }

    // A bisect started on a detached HEAD writes the commit instead of a branch.
    const bisected = (await readFile(join(gitDir, 'BISECT_START'), 'utf8').catch(() => '')).trim();

    return bisected === '' || /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(bisected) ? null : bisected;
}

/* The list with the branch of every checkout that a rebase or a bisect lists as detached; only those cost a read. */
export async function withOperationBranches(entries: Listed[]): Promise<Listed[]> {
    return await Promise.all(
        entries.map(async (entry) => {
            if (entry.branch !== null || entry.prunable) {
                return entry;
            }

            const branch = await operationBranch(entry.path);

            return branch === null ? entry : { ...entry, branch };
        })
    );
}

function worktreeBranches(entries: readonly Listed[]): Map<string, string> {
    return new Map(entries.flatMap((entry) => (entry.branch === null ? [] : [[entry.branch, entry.path] as const])));
}

/* One line per ref, in `REF_FORMAT`. */
export function parseRefs(output: string, kind: GitRef['kind'], worktrees: Map<string, string>, base: string | null): GitRef[] {
    const refs: GitRef[] = [];
    for (const line of output.split('\n')) {
        if (line === '') {
            continue;
        }
        const [name = '', at = '', head = '', commit = '', fullName = ''] = line.split(FIELD);
        // Git's own pointer at the remote's default branch is a symbolic ref, not a branch to check out. Newer git shortens it to the remote's bare name.
        if (kind === 'remote' && fullName.endsWith('/HEAD')) {
            continue;
        }
        const worktree = worktrees.get(name);
        refs.push({
            name,
            kind,
            fullName,
            current: head === '*',
            isDefault: name === base,
            ...(worktree ? { worktree } : {}),
            commit,
            at: Number.parseInt(at, 10) || 0
        });
    }
    return refs;
}

/* `stash list` writes the ref and the message it was saved under, one stash per line. */
function parseStashes(output: string): GitStash[] {
    const stashes: GitStash[] = [];
    for (const line of output.split('\n')) {
        if (line === '') {
            continue;
        }
        const [ref = '', ...rest] = line.split(FIELD);
        if (ref !== '') {
            stashes.push({ ref, message: rest.join(FIELD) });
        }
    }
    return stashes;
}

/*
 * Every branch the panel can put the checkout on, newest tip first: the local ones, then the remote
 * ones. A branch another worktree has out carries that path, because git refuses to check it out
 * twice and the menu says so before the checkout does.
 */
export async function listRefs(cwd: string): Promise<GitRefsResult> {
    const { truncated: _truncated, ...listed } = await readRefs(cwd);

    return listed;
}

/* `listRefs` with whether the cap left branches out, which the reply of `git.refs` does not say. */
export async function readRefs(cwd: string): Promise<GitRefsResult & { truncated: boolean }> {
    const top = await toplevel(cwd);
    const [locals, remotes, worktrees, stashes, base] = await Promise.all([
        git(['for-each-ref', '--sort=-committerdate', `--format=${REF_FORMAT}`, 'refs/heads'], top),
        git(['for-each-ref', '--sort=-committerdate', `--format=${REF_FORMAT}`, 'refs/remotes'], top),
        git(['worktree', 'list', '--porcelain'], top),
        git(['stash', 'list', `--format=%gd${FIELD}%gs`], top),
        resolveBase(top)
    ]);
    const branches = worktreeBranches(await withOperationBranches(parseWorktreeList(worktrees ?? '')));
    const local = parseRefs(locals ?? '', 'local', branches, base);
    const remote = parseRefs(remotes ?? '', 'remote', new Map(), base);
    return {
        refs: [...local.slice(0, MAX_REFS_PER_KIND), ...remote.slice(0, MAX_REFS_PER_KIND)],
        current: local.find((ref) => ref.current)?.name ?? null,
        stashes: parseStashes(stashes ?? ''),
        truncated: local.length > MAX_REFS_PER_KIND || remote.length > MAX_REFS_PER_KIND
    };
}

/*
 * The local branch a ref names, without `refs/heads/`, or null when it names none. Asked before git reads the ref
 * itself: with a tag `v2` beside a branch `v2`, git takes `v2` for the tag and lists the branch as `heads/v2`.
 */
export async function localBranch(cwd: string, ref: string): Promise<string | null> {
    for (const name of [`refs/heads/${ref}`, `refs/${ref}`, ref]) {
        if (name.startsWith('refs/heads/') && (await verifyRev(name, cwd)) !== null) {
            return name.slice('refs/heads/'.length);
        }
    }

    return null;
}

export interface GitTagRow {
    name: string;
    commit: string;
    at: number;
    /* What an annotated tag says; null for one that only names a commit. */
    message: string | null;
}

/* The tags that name a commit, the newest first by the date of the tag, or of its commit for one without a date of its own. */
export async function listTags(top: string, limit: number): Promise<{ tags: GitTagRow[]; truncated: boolean }> {
    // `*` reads what an annotated tag points at, and is empty for a tag that is a name alone.
    const format = ['%(refname)', '%(objecttype)', '%(objectname)', '%(*objecttype)', '%(*objectname)', '%(creatordate:unix)', '%(contents)'].join(FIELD);
    const output = await git(['for-each-ref', '--sort=-creatordate', `--count=${limit + 1}`, `--format=${format}%00`, 'refs/tags'], top);
    const records = (output ?? '')
        .split('\0')
        .map((record) => record.replace(/^\n/, ''))
        .filter(Boolean);
    const tags = records.slice(0, limit).flatMap((record): GitTagRow[] => {
        const [name = '', type = '', object = '', targetType = '', target = '', at = '', ...message] = record.split(FIELD);
        const annotated = type === 'tag';

        return name === '' || (annotated ? targetType : type) !== 'commit'
            ? []
            : [
                  {
                      name: name.slice('refs/tags/'.length),
                      commit: annotated ? target : object,
                      at: Number.parseInt(at, 10) || 0,
                      message: annotated ? message.join(FIELD).trimEnd() : null
                  }
              ];
    });

    return { tags, truncated: records.length > limit };
}

/* The commit a ref names and its subject, to show a person where a new branch would start. */
export async function readRefCommit(cwd: string, ref: string): Promise<GitRefCommitResult> {
    const top = await toplevel(cwd);
    const output = await git(['log', '-1', `--format=%H${FIELD}%s`, '--end-of-options', `${ref}^{commit}`], top);
    if (output === null || output.trim() === '') {
        throw new GitError('ref-not-found', `${ref} is not a branch, tag or commit of this repository.`);
    }
    const [commit = '', ...subject] = output.replace(/\n$/, '').split(FIELD);
    return { commit, subject: subject.join(FIELD) };
}
