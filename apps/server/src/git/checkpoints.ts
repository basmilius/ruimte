import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { KeyedSerializer } from '@adecore/utils/async';
import { fileExists } from '@adecore/utils/fs';
import type { ChatCheckpointDiff } from '@ruimte/contracts';
import { homeFolder } from '@ruimte/service/home';
import type { MachineHome } from '../disk/machine-home.ts';
import { addAll } from './add-all.ts';
import { diffTrees } from './diff.ts';
import { git, GitError, gitOrThrow, leavingOut, repositoryRoot, runGit, toplevel, verifyRev } from './run.ts';

export interface CheckpointService {
    take(cwd: string): Promise<string | null>;
    diff(cwd: string, tree: string): Promise<ChatCheckpointDiff | null>;
    /* The diff of a turn that ended, with the tree of the folder it was taken against: where that turn left the files. */
    settle(cwd: string, tree: string): Promise<{ diff: ChatCheckpointDiff; after: string } | null>;
    /* The commit HEAD points at, or null when unborn or outside a repository. */
    head(cwd: string): Promise<string | null>;
}

/* A folder's name with a short hash of its path, unique per checkout and still readable on disk. */
export function folderKey(path: string): string {
    return `${basename(path)}-${createHash('sha1').update(path).digest('hex').slice(0, 8)}`;
}

/* The name of the index file a checkout's turns are written through; removing a worktree removes it too. */
export function checkpointIndexFile(top: string): string {
    return `${folderKey(top)}.index`;
}

// Entries as `ls-files --stage -z` lists them: mode, object and stage, then a tab and the path.
type IndexEntries = readonly string[];

const LIST_ENTRIES = ['ls-files', '--cached', '--stage', '-z'];
// Only without a conflict (stage 0), since git writes no tree of an index that holds one.
const SUBMODULE_ENTRY = /^160000 [0-9a-f]+ 0\t(.+)$/s;

/* The files the checkout tracks although they are ignored (`git add -f`), or null when git fails. */
async function trackedIgnored(top: string, leftOut: readonly string[]): Promise<IndexEntries | null> {
    const listed = await git([...LIST_ENTRIES, '--ignored', '--exclude-standard', ...leavingOut(leftOut)], top);

    return listed?.split('\0').filter((entry) => entry !== '') ?? null;
}

/* What the checkout tracks and keeps off the disk, by a sparse checkout or a submodule nobody initialized; null when git fails. */
async function trackedOffDisk(top: string): Promise<IndexEntries | null> {
    // `-t` puts a tag and a space in front, and `S` is a file git does not expect on disk.
    const [sparse, listed] = await Promise.all([isSparse(top), git([...LIST_ENTRIES, '-t'], top)]);

    if (listed === null) {
        return null;
    }

    const entries: string[] = [];

    for (const tagged of listed.split('\0')) {
        const entry = tagged.slice(2);
        const submodule = SUBMODULE_ENTRY.exec(entry)?.[1];

        if ((sparse && tagged.startsWith('S ')) || (submodule !== undefined && (await isUninitialized(join(top, submodule))))) {
            entries.push(entry);
        }
    }

    return entries;
}

/* Git leaves an empty folder for a submodule it did not initialize; without that folder the submodule is deleted. */
async function isUninitialized(path: string): Promise<boolean> {
    const isFolder = await stat(path).then(
        (found) => found.isDirectory(),
        () => false
    );

    return isFolder && !(await fileExists(join(path, '.git')));
}

async function isSparse(top: string): Promise<boolean> {
    return (await git(['config', '--type=bool', 'core.sparseCheckout'], top))?.trim() === 'true';
}

async function gitWithInput(args: string[], top: string, env: Record<string, string>, records: readonly string[]): Promise<boolean> {
    return (await runGit(args, top, { env, stdin: records.map((record) => `${record}\0`).join('') })).code === 0;
}

/*
 * The tree of a checkpoint's index, with the tracked files an add of the working tree passes over: without
 * them the tree reads as if they were deleted. They go in a copy, since the index lives on between turns and
 * would keep a file the person stopped tracking.
 */
async function writeTree(top: string, index: string, leftOut: readonly string[]): Promise<string | null> {
    const [ignored, offDisk] = await Promise.all([trackedIgnored(top, leftOut), trackedOffDisk(top)]);

    if (ignored === null || offDisk === null) {
        return null;
    }

    if (ignored.length === 0 && offDisk.length === 0) {
        return await git(['write-tree'], top, { GIT_INDEX_FILE: index });
    }

    const scratch = await mkdtemp(join(tmpdir(), 'ruimte-checkpoint-'));

    try {
        const env = { GIT_INDEX_FILE: join(scratch, 'index') };

        // Git writes no index for a checkout with nothing on disk to add.
        if (await fileExists(index)) {
            await copyFile(index, env.GIT_INDEX_FILE);
        }

        if (!(await addIgnored(top, env, ignored))) {
            return null;
        }

        // Last, because an add would take a file that is not on disk out again.
        if (!(await addEntries(top, env, offDisk))) {
            return null;
        }

        // A partial clone lacks the files a sparse checkout keeps off the disk, and git would download each of them to check.
        return await git(['write-tree', '--missing-ok'], top, env);
    } finally {
        await rm(scratch, { recursive: true, force: true });
    }
}

function addEntries(top: string, env: Record<string, string>, entries: IndexEntries): Promise<boolean> {
    return gitWithInput(['update-index', '-z', '--index-info'], top, env, entries);
}

/* Adds these entries and brings them up to what the working tree holds, a deleted file included. */
async function addIgnored(top: string, env: Record<string, string>, entries: IndexEntries): Promise<boolean> {
    // Without a path the update would run over the whole checkout.
    if (entries.length === 0) {
        return true;
    }

    const paths = entries.map((entry) => entry.slice(entry.indexOf('\t') + 1));
    const update = ['add', '--update', '--sparse', '--pathspec-from-file=-', '--pathspec-file-nul'];

    return (await addEntries(top, env, entries)) && (await gitWithInput(update, top, { ...env, GIT_LITERAL_PATHSPECS: '1' }, paths));
}

// One index per repository, and one turn at a time in it: two chats in the same folder would
// otherwise fight over the lock file git writes next to it.
const queue = new KeyedSerializer();

/*
 * Capture each turn as a git tree through a private `GIT_INDEX_FILE`, leaving the person's index,
 * stashes and commits untouched. Failure returns null so the UI can use the CLI's change report.
 */
export class Checkpoints implements CheckpointService {
    readonly root: string;
    private readonly machineHome: MachineHome;

    constructor(home: string, machineHome: MachineHome) {
        this.root = homeFolder(home, 'checkpoints');
        this.machineHome = machineHome;
    }

    /* The tree of the working tree as it is now, or null when there is nothing to checkpoint. */
    async take(cwd: string): Promise<string | null> {
        const top = await repositoryRoot(cwd);
        return top === null ? null : await this.takeAt(top);
    }

    /*
     * What changed since that tree under the chat's own folder: one unified diff per file, with the
     * counts the card shows. The tree holds the whole repository, but a chat in a subfolder (or in a
     * worktree of its own, which is its own repository root) only answers for what lies under it.
     */
    async diff(cwd: string, tree: string): Promise<ChatCheckpointDiff | null> {
        return (await this.settle(cwd, tree))?.diff ?? null;
    }

    async settle(cwd: string, tree: string): Promise<{ diff: ChatCheckpointDiff; after: string } | null> {
        const [top, prefix] = await Promise.all([repositoryRoot(cwd), git(['rev-parse', '--show-prefix'], cwd)]);
        if (top === null || prefix === null) {
            return null;
        }
        // The working tree as a tree of its own, so files the agent created are in the comparison
        // (`git diff <tree>` against the working tree only sees what git already tracks).
        const now = await this.takeAt(top);
        if (now === null) {
            return null;
        }
        // A tree taken before the home was left out still holds it, so the diff leaves it out too.
        const diff = await diffTrees(top, tree, now, prefix.trim(), undefined, await this.machineHome.stateWithin(top));
        return diff === null ? null : { diff, after: now };
    }

    head(cwd: string): Promise<string | null> {
        return verifyRev('HEAD^{commit}', cwd);
    }

    /* Whether git still has a tree; one no ref points at is collected after a while. */
    async exists(cwd: string, tree: string): Promise<boolean> {
        return (await runGit(['cat-file', '-e', `${tree}^{tree}`], cwd)).code === 0;
    }

    /*
     * Puts a checkout's files to a tree and its index back on HEAD, so what differs from HEAD stays as
     * unstaged changes, the way the agent left it. Ignored files git does not track were never in the tree and stay.
     * Only ever run on a checkout nobody works in yet: it throws away what the working tree held.
     */
    async restore(cwd: string, tree: string): Promise<void> {
        const top = await toplevel(cwd);
        await gitOrThrow(['read-tree', '-u', '--reset', tree], top);

        if (await isSparse(top)) {
            await this.restoreOutsideSparse(top, tree);
        }

        await gitOrThrow(['reset', '--quiet'], top);
    }

    /* A sparse checkout writes nothing outside its folders, also not what the agent made or changed there. */
    private async restoreOutsideSparse(top: string, tree: string): Promise<void> {
        const changed = await gitOrThrow(['diff', '--name-only', '--no-renames', '--ignore-submodules=none', '--diff-filter=d', '-z', 'HEAD', tree], top);

        if (changed === '') {
            return;
        }

        const { code, stderr } = await runGit(
            ['restore', `--source=${tree}`, '--worktree', '--ignore-skip-worktree-bits', '--pathspec-from-file=-', '--pathspec-file-nul'],
            top,
            { env: { GIT_LITERAL_PATHSPECS: '1' }, stdin: changed }
        );

        if (code !== 0) {
            throw new GitError('git-failed', stderr.trim() || 'git restore failed');
        }
    }

    private async takeAt(top: string): Promise<string | null> {
        try {
            await mkdir(this.root, { recursive: true, mode: 0o700 });
        } catch {
            return null;
        }
        const index = join(this.root, checkpointIndexFile(top));
        const leftOut = await this.machineHome.stateWithin(top);
        return await queue.run(index, async () => {
            const env = { GIT_INDEX_FILE: index };
            // Only this queue writes the index, so a lock here is one a stopped daemon left behind.
            await rm(`${index}.lock`, { force: true });

            if (!(await addAll(top, env, leftOut))) {
                return null;
            }

            // The index lives on between turns and may still hold what an earlier daemon added from the home.
            const stale = leftOut.map((path) => `:(literal)${path}`);
            if (stale.length > 0 && (await git(['rm', '-r', '--cached', '--quiet', '--ignore-unmatch', '--', ...stale], top, env)) === null) {
                return null;
            }

            return (await writeTree(top, index, leftOut))?.trim() || null;
        });
    }
}
