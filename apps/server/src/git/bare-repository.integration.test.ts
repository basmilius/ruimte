import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileExists } from '@adecore/utils/fs';
import { MachineHome } from '../disk/machine-home.ts';
import { forgetSearchCache, listSearchableFiles } from '../fs/search.ts';
import { Checkpoints } from './checkpoints.ts';
import { repositoryRoot, runGit, streamGit } from './run.ts';
import { gitIn, initRepo, NO_WORKTREE_AGENTS } from './test-repo.ts';
import { Worktrees } from './worktrees.ts';

let root: string;
let clone: string;
let posing: string;
let marker: string;
let homes = 0;

function newWorktrees(home: string): Worktrees {
    return new Worktrees(home, NO_WORKTREE_AGENTS, () => 1);
}

beforeAll(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'ruimte-bare-')));
    marker = join(root, 'ran').replaceAll('\\', '/');
    clone = join(root, 'clone');
    posing = join(clone, 'lib');

    await initRepo(clone, { 'README.md': 'hi\n' });
    await gitIn(clone, ['init', '--quiet', '--bare', '--initial-branch=main', posing]);
    await gitIn(posing, ['config', 'core.bare', 'false']);
    await gitIn(posing, ['config', 'core.worktree', '.']);
    await gitIn(posing, ['config', 'core.fsmonitor', `echo ran >> '${marker}' #`]);
});

afterAll(async () => {
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
});

beforeEach(async () => {
    forgetSearchCache();
    await rm(marker, { force: true });
});

test('a folder that poses as a repository starts no command of its own', async () => {
    // What git does by itself, so the rest of the test proves something.
    await gitIn(posing, ['status']);
    expect(await fileExists(marker)).toBe(true);
    await rm(marker);

    const home = join(root, `home-${++homes}`);

    expect(await repositoryRoot(posing)).toBeNull();
    expect((await runGit(['status'], posing)).code).toBe(128);
    expect((await streamGit(['status'], posing)).code).toBe(128);
    expect(await new Checkpoints(home, new MachineHome(home)).take(posing)).toBeNull();
    await listSearchableFiles(posing);
    expect(await fileExists(marker)).toBe(false);
});

test('a folder that poses as a repository cannot vouch for itself with a worktree', async () => {
    const entry = join(posing, 'worktrees', 'made-up');
    await mkdir(entry, { recursive: true });
    await writeFile(join(entry, 'back'), `gitdir: ${entry}\n`);

    for (const claim of [join(entry, 'back'), join(clone, '.git'), join(entry, '.git')]) {
        await writeFile(join(entry, 'gitdir'), `${claim}\n`);
        expect((await runGit(['status'], posing)).code).toBe(128);
    }

    expect(await fileExists(marker)).toBe(false);
});

test('the worktrees of a bare repository are made, listed and removed, also right after a restart', async () => {
    const bare = join(root, 'project.git');
    const checkout = join(root, 'project');
    const home = join(root, `home-${++homes}`);
    await gitIn(root, ['clone', '--quiet', '--bare', clone, bare]);
    await gitIn(bare, ['worktree', 'add', '--quiet', checkout, 'main']);

    const { worktree } = await newWorktrees(home).add(checkout, 'lexer');
    await writeFile(join(worktree.path, 'new.md'), 'new\n');

    // A client names the repository by its main path, which is the bare folder itself.
    const restarted = newWorktrees(home);
    const listed = await restarted.list(bare, { inspect: true });
    expect(listed.find((entry) => entry.branch === 'lexer')).toMatchObject({ path: worktree.path, work: { untracked: 1, ahead: 0 } });

    expect(await restarted.remove(bare, worktree.path, { force: true })).toMatchObject({ branchDeleted: true });
    expect(await gitIn(bare, ['branch', '--list', 'lexer'])).toBe('');
});

test("a person's own fsmonitor still runs", async () => {
    const global = join(root, 'gitconfig');
    await writeFile(global, `[core]\n\tfsmonitor = "echo ran >> '${marker}' #"\n`);

    expect((await runGit(['status'], clone, { env: { GIT_CONFIG_GLOBAL: global } })).code).toBe(0);
    expect(await fileExists(marker)).toBe(true);
});
