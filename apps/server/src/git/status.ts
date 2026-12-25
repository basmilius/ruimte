import { GIT_STATUS_MAX_FILES, type GitFile, type GitStatus } from '@ruimte/contracts';
import { operationOf } from './conflict.ts';
import { parseNumstat, type Numstat } from './diff.ts';
import { LEAVE_NOTHING_OUT, leavingOut, readGit, repositoryRoot, verifyRev, type LeftOut } from './run.ts';
import { untrackedNumstat } from './untracked-lines.ts';

// A cold text count reads the whole file, so only the first untracked files get real counts.
const MAX_UNTRACKED_COUNTS = 100;
// How many of those are open at once, so a folder of new files does not hold a descriptor each.
const COUNT_CONCURRENCY = 8;
// The base branch of a repository moves about as often as its remote does.
const BASE_TTL_MS = 5 * 60 * 1000;
// A repository grows past the watch limit or shrinks below it over days, not seconds.
const TRACKED_TTL_MS = 5 * 60 * 1000;

const EMPTY: GitStatus = {
    repo: false,
    root: null,
    branch: null,
    detached: false,
    upstream: null,
    ahead: 0,
    behind: 0,
    base: null,
    mergeBase: null,
    files: [],
    truncated: false,
    live: true
};

interface PorcelainEntry {
    path: string;
    oldPath?: string;
    /* The porcelain letter for the index side, `.` when the index holds what HEAD holds. */
    index: string;
    /* The same for the working tree side. */
    worktree: string;
    unmerged: boolean;
    untracked: boolean;
}

interface PorcelainStatus {
    branch: string | null;
    detached: boolean;
    upstream: string | null;
    ahead: number;
    behind: number;
    entries: PorcelainEntry[];
}

function count(field: string | undefined): number {
    const parsed = Number.parseInt(field ?? '', 10);
    return Number.isNaN(parsed) ? 0 : Math.abs(parsed);
}

/* A `1`, `2` or `u` record: the two status letters come second and the path takes the fields from `pathAt` on. */
function changedEntry(record: string, pathAt: number, unmerged: boolean): PorcelainEntry {
    const statusEnd = record.indexOf(' ', 2);
    const xy = record.slice(2, statusEnd < 0 ? record.length : statusEnd);
    const fallback = unmerged ? 'U' : '.';
    let start = 0;

    for (let field = 0; field < pathAt; field++) {
        const end = record.indexOf(' ', start);

        if (end < 0) {
            start = record.length;

            break;
        }

        start = end + 1;
    }

    return { path: record.slice(start), index: xy[0] ?? fallback, worktree: xy[1] ?? fallback, unmerged, untracked: false };
}

/*
 * `status --porcelain=v2 --branch -z`: header lines start with `#`, an ordinary change with `1`, a
 * rename with `2`, an unmerged file with `u` and an untracked one with `?`. Every record is NUL
 * terminated, and a rename writes the path it came from as the record right after its own, which is
 * why this walks the records with an index instead of a for-of.
 */
export function parsePorcelain(output: string): PorcelainStatus {
    const records = output.split('\0');
    const status: PorcelainStatus = { branch: null, detached: false, upstream: null, ahead: 0, behind: 0, entries: [] };
    for (let i = 0; i < records.length; i += 1) {
        const record = records[i];
        if (record === undefined || record === '') {
            continue;
        }
        if (record.startsWith('# branch.head ')) {
            const head = record.slice('# branch.head '.length);
            status.detached = head === '(detached)';
            status.branch = status.detached ? null : head;
        } else if (record.startsWith('# branch.upstream ')) {
            status.upstream = record.slice('# branch.upstream '.length);
        } else if (record.startsWith('# branch.ab ')) {
            const [ahead, behind] = record.slice('# branch.ab '.length).split(' ');
            status.ahead = count(ahead);
            status.behind = count(behind);
        } else if (record.startsWith('1 ')) {
            status.entries.push(changedEntry(record, 8, false));
        } else if (record.startsWith('2 ')) {
            i += 1;
            status.entries.push({ ...changedEntry(record, 9, false), oldPath: records[i] ?? '' });
        } else if (record.startsWith('u ')) {
            status.entries.push(changedEntry(record, 10, true));
        } else if (record.startsWith('? ')) {
            status.entries.push({ path: record.slice(2), index: '?', worktree: '?', unmerged: false, untracked: true });
        }
    }
    return status;
}

function byPath(output: string | null): Map<string, Numstat> {
    const counts = new Map<string, Numstat>();
    for (const entry of parseNumstat(output ?? '')) {
        counts.set(entry.path, entry);
    }
    return counts;
}

/* What an untracked file would add: it has no history, so it is the whole file against `/dev/null`. */
async function untrackedCounts(root: string, paths: string[], now: number): Promise<Map<string, Numstat>> {
    const counts = new Map<string, Numstat>();
    for (let i = 0; i < paths.length; i += COUNT_CONCURRENCY) {
        const results = await Promise.all(paths.slice(i, i + COUNT_CONCURRENCY).map((path) => untrackedNumstat(root, path, now)));
        for (const stat of results) {
            if (stat !== null) {
                counts.set(stat.path, stat);
            }
        }
    }
    return counts;
}

const baseCache = new Map<string, { base: string | null; at: number }>();

// The remote's own default branch first, then the names a repository without a remote uses.
const BASE_CANDIDATES: ReadonlyArray<{ ref: string; name: string }> = [
    { ref: 'refs/remotes/origin/main', name: 'origin/main' },
    { ref: 'refs/remotes/origin/master', name: 'origin/master' },
    { ref: 'refs/heads/main', name: 'main' },
    { ref: 'refs/heads/master', name: 'master' }
];

/* The refs `resolveBase` reads besides the base itself: the remote's default, and every candidate while none was found. */
export function baseSearchRefs(base: string | null): string[] {
    return ['refs/remotes/origin/HEAD', ...(base === null ? BASE_CANDIDATES.map((candidate) => candidate.ref) : [])];
}

const linkedCache = new Map<string, boolean>();

/*
 * Whether the checkout is a linked worktree rather than the repository's main one: its own git folder
 * differs from the shared one. A submodule's do not, where a `.git` file alone would say yes. A root
 * stays what it is, so the answer is kept.
 */
async function isLinkedWorktree(root: string): Promise<boolean> {
    const cached = linkedCache.get(root);
    if (cached !== undefined) {
        return cached;
    }
    const printed = await readGit(['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir'], root);
    const [own, common] = (printed ?? '').trim().split('\n');
    const linked = own !== undefined && common !== undefined && own !== '' && own !== common;
    if (printed !== null) {
        linkedCache.set(root, linked);
    }
    return linked;
}

/* The branch this repository's work is measured against, remembered per repository for a while. */
export async function resolveBase(root: string, now: number = Date.now()): Promise<string | null> {
    const cached = baseCache.get(root);
    if (cached && now - cached.at < BASE_TTL_MS) {
        return cached.base;
    }
    // A remote that renamed its default branch leaves origin/HEAD on a branch the next prune takes away.
    const remoteHead = (await verifyRev('refs/remotes/origin/HEAD', root)) !== null;
    let base = remoteHead ? (await readGit(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], root))?.trim() || null : null;
    if (base === null) {
        for (const candidate of BASE_CANDIDATES) {
            if ((await verifyRev(candidate.ref, root)) !== null) {
                base = candidate.name;
                break;
            }
        }
    }
    baseCache.set(root, { base, at: now });
    return base;
}

async function mergeBaseAgainst(cwd: string, base: string | null): Promise<string | null> {
    return base === null ? null : (await readGit(['merge-base', base, 'HEAD'], cwd))?.trim() || null;
}

/* Where this branch left the base branch, which is what the base scope of a diff starts from. */
export async function mergeBaseOf(cwd: string): Promise<string | null> {
    return await mergeBaseAgainst(cwd, await resolveBase(cwd));
}

/*
 * The merge base the base scope starts from when a ref is named, such as the branch a worktree was
 * made from; a ref that no longer resolves falls back to the repository's base branch.
 */
export async function mergeBaseWith(cwd: string, ref: string | undefined): Promise<string | null> {
    if (ref !== undefined) {
        const named = (await readGit(['merge-base', ref, 'HEAD'], cwd))?.trim();
        if (named) {
            return named;
        }
    }
    return await mergeBaseOf(cwd);
}

/* Only for the tests, which make a repository per case and would otherwise read the one before it. */
export function forgetBase(): void {
    baseCache.clear();
}

function fileOf(entry: PorcelainEntry, state: GitFile['state'], status: string, stat: Numstat | undefined): GitFile {
    return {
        path: entry.path,
        ...(entry.oldPath ? { oldPath: entry.oldPath } : {}),
        state,
        status,
        added: stat?.added ?? 0,
        deleted: stat?.deleted ?? 0,
        binary: stat?.binary ?? false
    };
}

/*
 * What the git panel draws: the branch and how far it is from its upstream and from the base
 * branch, and every changed file in the group it belongs to. A file that is staged and changed
 * again since is in two groups, with the counts of that side in each, which is what makes staging
 * one half of a file's changes readable. Renames keep the path they came from.
 */
export async function readStatus(cwd: string, now: number = Date.now()): Promise<GitStatus> {
    const root = await repositoryRoot(cwd);
    return root === null ? noRepository() : await readStatusAt(root, LEAVE_NOTHING_OUT, now);
}

export { repositoryRoot };

/* What a folder outside any repository reads as. */
export function noRepository(): GitStatus {
    return { ...EMPTY, files: [] };
}

export async function readStatusAt(root: string, leftOut: LeftOut = LEAVE_NOTHING_OUT, now: number = Date.now()): Promise<GitStatus> {
    const porcelain = await readGit(['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', ...leavingOut(await leftOut(root))], root);
    if (porcelain === null) {
        return noRepository();
    }
    const parsed = parsePorcelain(porcelain);
    const entries = parsed.entries.slice(0, GIT_STATUS_MAX_FILES);
    // A clean checkout has no counts to read, and most status reads are of one.
    const clean = parsed.entries.length === 0;
    const [staged, unstaged, base, operation, linked] = await Promise.all([
        clean ? new Map<string, Numstat>() : readGit(['diff', '--cached', '--numstat', '-z'], root).then(byPath),
        clean ? new Map<string, Numstat>() : readGit(['diff', '--numstat', '-z'], root).then(byPath),
        resolveBase(root, now),
        operationOf(root),
        isLinkedWorktree(root)
    ]);
    const untrackedPaths = entries
        .filter((entry) => entry.untracked)
        .slice(0, MAX_UNTRACKED_COUNTS)
        .map((entry) => entry.path);
    const [untracked, mergeBase] = await Promise.all([untrackedCounts(root, untrackedPaths, now), mergeBaseAgainst(root, base)]);
    const files: GitFile[] = [];
    for (const entry of entries) {
        if (entry.untracked) {
            files.push(fileOf(entry, 'untracked', '?', untracked.get(entry.path)));
        } else if (entry.unmerged) {
            files.push(fileOf(entry, 'conflicted', `${entry.index}${entry.worktree}`, unstaged.get(entry.path)));
        } else {
            if (entry.index !== '.') {
                files.push(fileOf(entry, 'staged', entry.index, staged.get(entry.path)));
            }
            if (entry.worktree !== '.') {
                files.push(fileOf(entry, 'unstaged', entry.worktree, unstaged.get(entry.path)));
            }
        }
    }

    // A file staged and changed again since takes two rows, so the entries alone do not keep the list under the cap.
    const kept = files.slice(0, GIT_STATUS_MAX_FILES);

    return {
        repo: true,
        ...(operation === null ? {} : { operation }),
        root,
        ...(linked ? { worktree: true } : {}),
        branch: parsed.branch,
        detached: parsed.detached,
        upstream: parsed.upstream,
        ahead: parsed.ahead,
        behind: parsed.behind,
        base,
        mergeBase,
        files: kept,
        truncated: parsed.entries.length > entries.length || files.length > kept.length,
        // The watcher is what knows whether this repository still gets its updates by itself; it
        // overwrites the flag on its way out, and a status asked for by hand is live by definition.
        live: true
    };
}

const trackedCache = new Map<string, { tracked: number; at: number }>();

/* How many files the index holds, which is the size a status run has to walk every time; remembered per repository for a while. */
export async function trackedFiles(root: string, now: number = Date.now()): Promise<number> {
    const cached = trackedCache.get(root);
    if (cached && now - cached.at < TRACKED_TTL_MS) {
        return cached.tracked;
    }
    const listed = await readGit(['ls-files', '-z'], root);
    const tracked = listed === null ? 0 : listed.split('\0').filter((path) => path !== '').length;
    trackedCache.set(root, { tracked, at: now });
    return tracked;
}
