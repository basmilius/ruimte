import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileExists } from '@adecore/utils/fs';
import { abortOperation, resolveConflict } from './conflict.ts';
import { gitIn, initRepo, NO_WORKTREE_AGENTS, testWorktrees } from './test-repo.ts';
import { WorktreeMerge } from './worktree-merge.ts';
import * as submodules from './worktree-submodules.ts';
import type { Worktrees } from './worktrees.ts';

// `git submodule` is a shell script, whose start alone can take a slow Windows runner past a unit test's five seconds.
let root: string;
let app: string;
let worktrees: Worktrees;
let made = 0;

const LOCAL = ['-c', 'protocol.file.allow=always'];

beforeAll(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'ruimte-worktree-submodules-')));
    app = join(root, 'app');
    await initRepo(join(root, 'lib'), { 'lib.txt': 'lib\n' });
    await initRepo(join(root, 'docs'), { 'docs.txt': 'docs\n' });
    await initRepo(app, { 'app.txt': 'app\n' });
    await gitIn(app, [...LOCAL, 'submodule', '--quiet', 'add', join(root, 'lib'), 'lib']);
    await gitIn(app, [...LOCAL, 'submodule', '--quiet', 'add', join(root, 'docs'), 'docs']);
    await gitIn(app, ['commit', '--quiet', '--message', 'submodules']);
    // A submodule the main checkout never initialized: the worktree leaves it empty too.
    await gitIn(app, ['submodule', '--quiet', 'deinit', '--force', 'docs']);
});

afterAll(async () => {
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
});

beforeEach(() => {
    worktrees = testWorktrees(join(root, `home-${++made}`), async () => ({ repos: [], truncated: false }));
});

test('a worktree gets the submodules the main checkout initialized, offline, pushing where the original pushes, on its branch', async () => {
    const { worktree, skipped } = await worktrees.add(app, 'feature', { madeBy: 'verb' });
    const lib = join(worktree.path, 'lib');

    expect(skipped).toEqual(['docs']);
    expect(await readFile(join(lib, 'lib.txt'), 'utf8')).toBe('lib\n');
    expect((await gitIn(lib, ['remote', 'get-url', 'origin'])).trim()).toBe(join(root, 'lib'));
    expect((await gitIn(lib, ['branch', '--show-current'])).trim()).toBe('feature');
    expect(await fileExists(join(worktree.path, 'docs', 'docs.txt'))).toBe(false);
});

test('a submodule that could not be given a push address of its own is named, however git calls the remote it was cloned from', async () => {
    const config = join(root, 'remote-name.gitconfig');
    const own = process.env.GIT_CONFIG_GLOBAL;
    await writeFile(config, '[clone]\n\tdefaultRemoteName = upstream\n');
    process.env.GIT_CONFIG_GLOBAL = config;

    try {
        expect((await worktrees.add(app, 'renamed-remote', { madeBy: 'verb' })).skipped?.sort()).toEqual(['docs', 'lib']);
    } finally {
        if (own === undefined) {
            delete process.env.GIT_CONFIG_GLOBAL;
        } else {
            process.env.GIT_CONFIG_GLOBAL = own;
        }
    }
});

test('a branch without a common ancestor is not merged where a submodule pointer may have moved unseen', async () => {
    const { worktree } = await worktrees.add(app, 'unrelated', { madeBy: 'verb' });
    const alone = (await gitIn(worktree.path, ['commit-tree', 'HEAD^{tree}', '-m', 'alone'])).trim();
    await gitIn(worktree.path, ['reset', '--quiet', '--hard', alone]);

    await expect(
        new WorktreeMerge(worktrees, NO_WORKTREE_AGENTS).merge(
            { repo: app, path: worktree.path, actionId: 'merge-unrelated', strategy: 'rebase' },
            () => undefined
        )
    ).rejects.toMatchObject({ code: 'git-failed', message: expect.stringContaining('could not be read, so nothing was merged') });
});

test('a commit in a submodule is work, and a clean worktree with submodules is removed', async () => {
    const { worktree } = await worktrees.add(app, 'counted', { madeBy: 'verb' });
    const lib = join(worktree.path, 'lib');
    await writeFile(join(lib, 'more.txt'), 'more\n');
    await gitIn(lib, ['add', '.']);
    await gitIn(lib, ['commit', '--quiet', '--message', 'more']);

    await expect(worktrees.remove(app, worktree.path)).rejects.toMatchObject({ code: 'worktree-has-work' });

    const clean = (await worktrees.add(app, 'clean', { madeBy: 'verb' })).worktree;
    await worktrees.remove(app, clean.path);

    expect(await fileExists(clean.path)).toBe(false);
    expect((await gitIn(app, ['config', '--get', 'submodule.lib.url'])).trim()).toBe(join(root, 'lib'));
});

test('a file saved in a submodule after the count but before the removal is refused, and the submodule keeps it', async () => {
    const { worktree } = await worktrees.add(app, 'late', { madeBy: 'verb' });
    const lib = join(worktree.path, 'lib');
    const clear = submodules.clearSubmodules;
    const spy = spyOn(submodules, 'clearSubmodules').mockImplementation(async (path, force) => {
        await writeFile(join(lib, 'late.md'), 'late\n');

        return await clear(path, force);
    });

    try {
        await expect(worktrees.remove(app, worktree.path)).rejects.toMatchObject({ code: 'worktree-has-work' });
        expect(await readFile(join(lib, 'late.md'), 'utf8')).toBe('late\n');

        await worktrees.remove(app, worktree.path, { force: true });
        expect(await fileExists(worktree.path)).toBe(false);
    } finally {
        spy.mockRestore();
    }
});

describe('beside a submodule commit that .gitmodules does not name', () => {
    let stray: string;

    beforeAll(async () => {
        stray = join(root, 'stray');
        await initRepo(stray, { 'stray.txt': 'stray\n' });
        await gitIn(stray, [...LOCAL, 'submodule', '--quiet', 'add', join(root, 'lib'), 'lib']);
        await gitIn(stray, ['update-index', '--add', '--cacheinfo', `160000,${'d'.repeat(40)},unnamed`]);
        await gitIn(stray, ['commit', '--quiet', '--message', 'submodules']);
    });

    test('a clean worktree is removed, and a commit only its submodule has is work', async () => {
        const clean = (await worktrees.add(stray, 'clean', { madeBy: 'verb' })).worktree;
        await worktrees.remove(stray, clean.path);
        expect(await fileExists(clean.path)).toBe(false);

        const { worktree } = await worktrees.add(stray, 'side', { madeBy: 'verb' });
        const lib = join(worktree.path, 'lib');
        await gitIn(lib, ['checkout', '--quiet', '-b', 'elsewhere']);
        await gitIn(lib, ['commit', '--quiet', '--allow-empty', '--message', 'elsewhere']);
        await gitIn(lib, ['checkout', '--quiet', 'side']);

        await expect(worktrees.remove(stray, worktree.path)).rejects.toMatchObject({ code: 'worktree-has-work' });
    });

    test('a commit in a submodule that lost its entry in .gitmodules is work', async () => {
        const { worktree } = await worktrees.add(stray, 'unmapped', { madeBy: 'verb' });
        const extra = join(worktree.path, 'extra');
        await gitIn(worktree.path, [...LOCAL, 'submodule', '--quiet', 'add', join(root, 'lib'), 'extra']);
        await gitIn(worktree.path, ['config', '--file', '.gitmodules', '--remove-section', 'submodule.extra']);
        await gitIn(worktree.path, ['add', '.gitmodules']);
        await gitIn(worktree.path, ['commit', '--quiet', '--message', 'extra without its entry']);
        await gitIn(extra, ['checkout', '--quiet', '-b', 'elsewhere']);
        await gitIn(extra, ['commit', '--quiet', '--allow-empty', '--message', 'only here']);
        await gitIn(extra, ['checkout', '--quiet', '-']);

        expect(await submodules.countOwnSubmoduleCommits(worktree.path, [stray])).toBe(1);
    });

    test('a submodule another checkout only links to is no copy of its own commits', async () => {
        const { worktree } = await worktrees.add(stray, 'aliased', { madeBy: 'verb' });
        const lib = join(worktree.path, 'lib');
        await gitIn(lib, ['commit', '--quiet', '--allow-empty', '--message', 'only here']);
        const other = join(root, 'alias');
        await mkdir(other);
        await symlink(lib, join(other, 'lib'), 'dir');

        expect(await submodules.countOwnSubmoduleCommits(worktree.path, [other])).toBe(1);
    });

    test('a forced removal leaves a checkout alone that a symlink on the way to a submodule leads to', async () => {
        const { worktree } = await worktrees.add(stray, 'linked', { madeBy: 'verb' });
        const outside = join(root, 'outside');
        await initRepo(join(outside, 'lib'), { 'keep.txt': 'keep\n' });
        await gitIn(worktree.path, ['update-index', '--add', '--cacheinfo', `160000,${'d'.repeat(40)},vendor/lib`]);
        await symlink(outside, join(worktree.path, 'vendor'), 'dir');

        await worktrees.remove(stray, worktree.path, { force: true });

        expect(await fileExists(worktree.path)).toBe(false);
        expect(await readFile(join(outside, 'lib', 'keep.txt'), 'utf8')).toBe('keep\n');
    });

    test('a merge that commits first brings the work in the submodule along', async () => {
        const { worktree } = await worktrees.add(stray, 'edited', { madeBy: 'verb' });
        const lib = join(worktree.path, 'lib');
        await writeFile(join(lib, 'lib.txt'), 'edited\n');
        await gitIn(lib, ['config', 'user.name', 'Ada']);
        await gitIn(lib, ['config', 'user.email', 'a@a']);

        await new WorktreeMerge(worktrees, NO_WORKTREE_AGENTS).merge(
            { repo: stray, path: worktree.path, actionId: 'merge-stray', strategy: 'merge', commitFirst: true, subject: 'Change lib' },
            () => undefined
        );
        const pointer = (await gitIn(stray, ['rev-parse', 'HEAD:lib'])).trim();

        expect(await gitIn(join(stray, 'lib'), ['show', `${pointer}:lib.txt`])).toBe('edited\n');
    });
});

describe('with ignore = all for the submodule', () => {
    beforeAll(async () => {
        await gitIn(app, ['config', 'submodule.lib.ignore', 'all']);
    });

    afterAll(async () => {
        await gitIn(app, ['config', '--unset', 'submodule.lib.ignore']);
    });

    test('changes and commits in it still count as work', async () => {
        const { worktree } = await worktrees.add(app, 'ignored', { madeBy: 'verb' });
        const lib = join(worktree.path, 'lib');
        await writeFile(join(lib, 'more.txt'), 'more\n');
        await expect(worktrees.remove(app, worktree.path)).rejects.toMatchObject({ code: 'worktree-has-work' });

        await gitIn(lib, ['add', '.']);
        await gitIn(lib, ['commit', '--quiet', '--message', 'more']);
        await expect(worktrees.remove(app, worktree.path)).rejects.toMatchObject({ code: 'worktree-has-work' });
        expect(await fileExists(join(lib, 'more.txt'))).toBe(true);
    });

    test('a merge that commits first brings its commit along', async () => {
        const { worktree } = await worktrees.add(app, 'ignored-merge', { madeBy: 'verb' });
        const lib = join(worktree.path, 'lib');
        await writeFile(join(lib, 'lib.txt'), 'ignored\n');
        await gitIn(lib, ['config', 'user.name', 'Ada']);
        await gitIn(lib, ['config', 'user.email', 'a@a']);

        const result = await new WorktreeMerge(worktrees, NO_WORKTREE_AGENTS).merge(
            { repo: app, path: worktree.path, actionId: 'merge-ignored', strategy: 'merge', commitFirst: true, subject: 'Change lib', remove: true },
            () => undefined
        );
        const pointer = (await gitIn(app, ['rev-parse', 'HEAD:lib'])).trim();

        expect(result.removed).toBe(true);
        expect(await gitIn(join(app, 'lib'), ['show', `${pointer}:lib.txt`])).toBe('ignored\n');
    });
});

test('a commit only the submodule of a worktree has is work, wherever it stands in there, until something else has it', async () => {
    const { worktree } = await worktrees.add(app, 'aside', { madeBy: 'verb' });
    const lib = join(worktree.path, 'lib');
    await gitIn(lib, ['checkout', '--quiet', '-b', 'side']);
    await gitIn(lib, ['commit', '--quiet', '--allow-empty', '--message', 'side']);
    await gitIn(lib, ['checkout', '--quiet', 'aside']);

    expect((await worktrees.list(app, { inspect: true })).find((entry) => entry.path === worktree.path)?.work).toMatchObject({ changed: 0, ahead: 1 });
    await expect(worktrees.remove(app, worktree.path)).rejects.toMatchObject({ code: 'worktree-has-work' });

    await gitIn(lib, ['push', '--quiet', 'origin', 'side']);
    await worktrees.remove(app, worktree.path);
    expect(await fileExists(worktree.path)).toBe(false);
});

test('a submodule commit another worktree holds too is no work, also when only the first is asked for', async () => {
    const first = (await worktrees.add(app, 'first', { madeBy: 'verb' })).worktree;
    const second = (await worktrees.add(app, 'second', { madeBy: 'verb' })).worktree;
    const lib = join(first.path, 'lib');
    await gitIn(lib, ['commit', '--quiet', '--allow-empty', '--message', 'shared']);
    const ahead = async (): Promise<number | undefined> => (await worktrees.list(app, { inspect: true, paths: [first.path] }))[0]?.work?.ahead;

    expect(await ahead()).toBe(1);

    await gitIn(lib, ['push', '--quiet', join(second.path, 'lib'), 'HEAD:refs/heads/shared']);
    expect(await ahead()).toBe(0);
});

test('a commit only a tag in the submodule holds is work', async () => {
    const { worktree } = await worktrees.add(app, 'tagged', { madeBy: 'verb' });
    const lib = join(worktree.path, 'lib');
    await gitIn(lib, ['checkout', '--quiet', '--detach']);
    await gitIn(lib, ['commit', '--quiet', '--allow-empty', '--message', 'tagged']);
    await gitIn(lib, ['tag', 'try']);
    await gitIn(lib, ['checkout', '--quiet', 'tagged']);

    await expect(worktrees.remove(app, worktree.path)).rejects.toMatchObject({ code: 'worktree-has-work' });
});

test('a merge into a checkout without the submodule keeps the worktree that holds its commits, and force lets them go', async () => {
    const other = (await worktrees.add(app, 'bare', { madeBy: 'verb' })).worktree;
    await rm(join(other.path, 'lib'), { recursive: true });
    const { worktree } = await worktrees.add(app, 'kept', { madeBy: 'verb' });
    const lib = join(worktree.path, 'lib');
    await gitIn(lib, ['commit', '--quiet', '--allow-empty', '--message', 'kept']);
    await gitIn(worktree.path, ['commit', '--quiet', '--all', '--message', 'pointer']);

    const result = await new WorktreeMerge(worktrees, NO_WORKTREE_AGENTS).merge(
        { repo: app, path: worktree.path, actionId: 'merge-kept', strategy: 'squash', into: 'bare', remove: true },
        () => undefined
    );

    expect(result).toMatchObject({ removed: false, kept: expect.stringContaining('1 commit that main lacks') });
    expect(await fileExists(join(lib, 'lib.txt'))).toBe(true);

    await worktrees.remove(app, worktree.path, { force: true });
    expect(await fileExists(worktree.path)).toBe(false);
});

test("a merge commits a submodule's work, carries its commit into the main checkout's submodule and moves only the pointer", async () => {
    const { worktree } = await worktrees.add(app, 'pointer', { madeBy: 'verb', nodeId: 'chat-1' });
    await writeFile(join(worktree.path, 'lib', 'lib.txt'), 'changed\n');
    // The merge commits in the submodule with git as the daemon runs it, which reads the identity from the clone's own configuration on a runner.
    await gitIn(join(worktree.path, 'lib'), ['config', 'user.name', 'Ada']);
    await gitIn(join(worktree.path, 'lib'), ['config', 'user.email', 'a@a']);

    const result = await new WorktreeMerge(worktrees, NO_WORKTREE_AGENTS).merge(
        { repo: app, path: worktree.path, actionId: 'merge-1', strategy: 'merge', commitFirst: true, subject: 'Change lib' },
        () => undefined
    );
    const pointer = (await gitIn(app, ['rev-parse', 'HEAD:lib'])).trim();

    expect(result.conflicts).toBeUndefined();
    expect((await gitIn(join(app, 'lib'), ['rev-parse', 'refs/ruimte/worktrees/pointer'])).trim()).toBe(pointer);
    expect(await readFile(join(app, 'lib', 'lib.txt'), 'utf8')).toBe('lib\n');
});

test('two branches that moved one pointer apart conflict on it, and an agent gets the merge taken back', async () => {
    const { worktree } = await worktrees.add(app, 'apart', { madeBy: 'verb', nodeId: 'chat-2' });
    const commitIn = async (checkout: string, body: string): Promise<void> => {
        await writeFile(join(checkout, 'lib', 'lib.txt'), body);
        await gitIn(join(checkout, 'lib'), ['commit', '--quiet', '--all', '--message', body]);
        await gitIn(checkout, ['commit', '--quiet', '--all', '--message', `lib: ${body}`]);
    };
    await commitIn(worktree.path, 'theirs\n');
    await commitIn(app, 'ours\n');
    const before = (await gitIn(app, ['rev-parse', 'HEAD'])).trim();

    await expect(
        new WorktreeMerge(worktrees, NO_WORKTREE_AGENTS).merge({ repo: app, path: worktree.path, actionId: 'merge-2', strategy: 'merge' }, () => undefined, {
            cleanTarget: true,
            abortOnConflict: true
        })
    ).rejects.toMatchObject({ code: 'merge-conflict', message: expect.stringContaining('lib') });
    expect((await gitIn(app, ['rev-parse', 'HEAD'])).trim()).toBe(before);

    const waiting = await new WorktreeMerge(worktrees, NO_WORKTREE_AGENTS).merge(
        { repo: app, path: worktree.path, actionId: 'merge-3', strategy: 'merge' },
        () => undefined
    );
    const theirs = (await gitIn(worktree.path, ['rev-parse', 'HEAD:lib'])).trim();

    expect(waiting.conflicts).toEqual(['lib']);
    expect(await resolveConflict({ cwd: app, path: 'lib', take: 'theirs' })).toBe(0);
    expect((await gitIn(app, ['rev-parse', ':lib'])).trim()).toBe(theirs);
    await abortOperation(app);
});

test('a pointer to a commit the worktree cannot hand over fails the merge before it moves anything', async () => {
    const { worktree } = await worktrees.add(app, 'lost', { madeBy: 'verb', nodeId: 'chat-4' });
    await gitIn(worktree.path, ['update-index', '--cacheinfo', `160000,${'d'.repeat(40)},lib`]);
    await gitIn(worktree.path, ['commit', '--quiet', '--message', 'lost pointer']);
    // Otherwise the checkout of lib, which differs from the pointer, counts as uncommitted work before the carry is reached.
    await rm(join(worktree.path, 'lib'), { recursive: true });
    await mkdir(join(worktree.path, 'lib'));
    const before = (await gitIn(app, ['rev-parse', 'HEAD'])).trim();

    await expect(
        new WorktreeMerge(worktrees, NO_WORKTREE_AGENTS).merge({ repo: app, path: worktree.path, actionId: 'merge-4', strategy: 'merge' }, () => undefined)
    ).rejects.toMatchObject({ code: 'git-failed', message: expect.stringContaining('The submodule lib on lost') });
    expect((await gitIn(app, ['rev-parse', 'HEAD'])).trim()).toBe(before);
});

test('a merge carries the commit of a submodule inside a submodule too', async () => {
    const outer = join(root, 'outer');
    const shell = join(root, 'shell');
    await initRepo(join(root, 'inner'), { 'inner.txt': 'inner\n' });
    await initRepo(outer, { 'outer.txt': 'outer\n' });
    await gitIn(outer, [...LOCAL, 'submodule', '--quiet', 'add', join(root, 'inner'), 'inner']);
    await gitIn(outer, ['commit', '--quiet', '--message', 'inner']);
    await initRepo(shell, { 'shell.txt': 'shell\n' });
    await gitIn(shell, [...LOCAL, 'submodule', '--quiet', 'add', outer, 'outer']);
    await gitIn(shell, [...LOCAL, 'submodule', '--quiet', 'update', '--init', '--recursive']);
    await gitIn(shell, ['commit', '--quiet', '--message', 'outer']);
    const { worktree } = await worktrees.add(shell, 'deep', { madeBy: 'verb', nodeId: 'chat-5' });
    const inner = join(worktree.path, 'outer', 'inner');
    await writeFile(join(inner, 'inner.txt'), 'deeper\n');
    await gitIn(inner, ['commit', '--quiet', '--all', '--message', 'deeper']);
    await gitIn(join(worktree.path, 'outer'), ['commit', '--quiet', '--all', '--message', 'inner moved']);
    await gitIn(worktree.path, ['commit', '--quiet', '--all', '--message', 'outer moved']);
    const pointer = (await gitIn(join(worktree.path, 'outer'), ['rev-parse', 'HEAD:inner'])).trim();

    await new WorktreeMerge(worktrees, NO_WORKTREE_AGENTS).merge({ repo: shell, path: worktree.path, actionId: 'merge-5', strategy: 'merge' }, () => undefined);

    expect((await gitIn(join(shell, 'outer', 'inner'), ['rev-parse', 'refs/ruimte/worktrees/deep'])).trim()).toBe(pointer);
});
