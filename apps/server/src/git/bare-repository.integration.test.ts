import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileExists } from '@adecore/utils/fs';
import { MachineHome } from '../disk/machine-home.ts';
import { forgetSearchCache, listSearchableFiles } from '../fs/search.ts';
import { GitActions } from './actions.ts';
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

/* A folder laid out as a repository whose configuration names a command, with the empty folders a commit would drop kept. */
async function pose(folder: string): Promise<void> {
    await gitIn(root, ['init', '--quiet', '--bare', '--initial-branch=main', folder]);
    await gitIn(folder, ['config', 'core.bare', 'false']);
    await gitIn(folder, ['config', 'core.worktree', '.']);
    await gitIn(folder, ['config', 'core.fsmonitor', `echo ran >> '${marker}' #`]);
    await writeFile(join(folder, 'refs', 'keep'), '');
    await writeFile(join(folder, 'objects', 'keep'), '');
}

async function expectRefused(folder: string): Promise<void> {
    expect((await runGit(['status'], folder)).code).toBe(128);
    expect((await streamGit(['status'], folder)).code).toBe(128);
    expect(await fileExists(marker)).toBe(false);
}

beforeAll(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'ruimte-bare-')));
    marker = join(root, 'ran').replaceAll('\\', '/');
    clone = join(root, 'clone');
    posing = join(clone, 'lib');

    await initRepo(clone, { 'README.md': 'hi\n' });
    await pose(posing);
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

// Windows makes no symlink without a right most people lack, and git then checks out a plain file.
test.skipIf(process.platform === 'win32')('a folder in a clone cannot vouch for itself through a symlink to a real worktree', async () => {
    const source = join(root, 'source');
    const cloned = join(root, 'cloned');
    await initRepo(source, { 'README.md': 'hi\n' });

    for (const [name, entry] of [
        ['all', null],
        ['one', 'job']
    ] as const) {
        const folder = join(source, name);
        await pose(folder);

        if (entry === null) {
            await symlink('../.git/worktrees', join(folder, 'worktrees'));
        } else {
            await mkdir(join(folder, 'worktrees'));
            await symlink(`../../.git/worktrees/${entry}`, join(folder, 'worktrees', entry));
        }
    }

    await gitIn(source, ['add', '--all']);
    await gitIn(source, ['commit', '--quiet', '--message', 'pose']);
    await gitIn(root, ['clone', '--quiet', source, cloned]);
    await newWorktrees(join(root, `home-${++homes}`)).add(cloned, 'job');

    await expectRefused(join(cloned, 'all'));
    await expectRefused(join(cloned, 'one'));
});

test.skipIf(process.platform === 'win32')('a relative path in a real worktree is not read from where a symlink stands', async () => {
    const bare = join(root, 'relative.git');
    const checkout = join(root, 'relative');
    await gitIn(root, ['clone', '--quiet', '--bare', clone, bare]);
    await gitIn(bare, ['worktree', 'add', '--quiet', '--relative-paths', checkout, 'main']);

    // The checkout's own `.git` says `../relative.git/worktrees/relative`, which from `deep/link` would be this folder.
    const folder = join(checkout, 'deep', 'relative.git');
    await mkdir(join(checkout, 'deep'));
    await symlink('..', join(checkout, 'deep', 'link'));
    await pose(folder);
    await mkdir(join(folder, 'worktrees', 'relative'), { recursive: true });
    await writeFile(join(folder, 'worktrees', 'relative', 'gitdir'), '../../../link/.git\n');
    await writeFile(join(folder, 'worktrees', 'relative', 'commondir'), '../..\n');
    await expectRefused(folder);

    await writeFile(join(folder, 'commondir'), '../../../relative.git\n');
    await expectRefused(folder);
    expect((await runGit(['worktree', 'list'], bare)).code).toBe(0);
});

test('a checkout whose git folder stands apart gets worktrees', async () => {
    const checkout = join(root, 'apart');
    await gitIn(root, ['clone', '--quiet', '--separate-git-dir', join(root, 'apart.git'), clone, checkout]);
    const worktrees = newWorktrees(join(root, `home-${++homes}`));

    const { worktree } = await worktrees.add(checkout, 'lexer');
    expect((await worktrees.list(checkout)).map((entry) => entry.branch)).toEqual(['lexer']);
    expect(await worktrees.remove(checkout, worktree.path)).toMatchObject({ branchDeleted: true });
});

test('a submodule in a worktree of a bare repository gets worktrees', async () => {
    const module = join(root, 'module');
    const outer = join(root, 'outer');
    const checkout = join(root, 'outer-main');
    await initRepo(module, { 'm.txt': 'm\n' });
    await initRepo(outer, { 'README.md': 'hi\n' });
    await gitIn(outer, ['-c', 'protocol.file.allow=always', 'submodule', 'add', '--quiet', module, 'module']);
    await gitIn(outer, ['commit', '--quiet', '--message', 'module']);
    await gitIn(root, ['clone', '--quiet', '--bare', outer, join(root, 'outer.git')]);
    await gitIn(join(root, 'outer.git'), ['worktree', 'add', '--quiet', checkout, 'main']);
    await gitIn(checkout, ['-c', 'protocol.file.allow=always', 'submodule', 'update', '--init', '--quiet']);

    const { worktree } = await newWorktrees(join(root, `home-${++homes}`)).add(join(checkout, 'module'), 'lexer');
    expect(await fileExists(join(worktree.path, 'm.txt'))).toBe(true);
});

test('a hook of the repository can work in a bare repository', async () => {
    const hooked = join(root, 'hooked');
    const mirror = join(root, 'mirror.git');
    await initRepo(hooked, { 'README.md': 'hi\n' });
    await gitIn(root, ['clone', '--quiet', '--bare', hooked, mirror]);
    await writeFile(
        join(hooked, '.git', 'hooks', 'pre-commit'),
        `#!/bin/sh\nunset GIT_DIR GIT_INDEX_FILE\ngit -C '${mirror.replaceAll('\\', '/')}' rev-parse HEAD\n`,
        {
            mode: 0o755
        }
    );
    await writeFile(join(hooked, 'new.md'), 'new\n');

    const result = await new GitActions().run({ actionId: 'commit', cwd: hooked, kind: 'commit', subject: 'add new', stageAll: true }, () => undefined);
    expect(result.summary).toBe('Committed add new.');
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
