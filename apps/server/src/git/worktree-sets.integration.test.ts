import { afterAll, beforeAll, beforeEach, expect, spyOn, test } from 'bun:test';
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileExists } from '@adecore/utils/fs';
import { isWithin } from '@adecore/utils/path';
import { checkCwd } from '../agent-calls/project-paths.ts';
import { folderKey } from './checkpoints.ts';
import { listRepos } from './repos.ts';
import { gitIn, initRepo, NO_WORKTREE_AGENTS, testWorktrees } from './test-repo.ts';
import { checkoutHost, type CheckoutHost } from './worktree-host.ts';
import type { WorktreeAgents } from './worktree-merge.ts';
import { WorktreeSets } from './worktree-sets.ts';
import type { Worktrees } from './worktrees.ts';

let root: string;
let plain: string;
let rooted: string;
let worktrees: Worktrees;
let sets: WorktreeSets;
let host: CheckoutHost;
let homes = 0;

beforeAll(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'ruimte-worktree-sets-')));
    plain = join(root, 'plain');
    await initRepo(join(plain, 'api'), { 'api.md': 'api\n' });
    await initRepo(join(plain, 'web'), { 'web.md': 'web\n' });
    rooted = join(root, 'rooted');
    await initRepo(rooted, { 'root.md': 'root\n' });
    await initRepo(join(rooted, 'lib'), { 'lib.md': 'lib\n' });
});

afterAll(async () => {
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
});

beforeEach(() => {
    worktrees = testWorktrees(join(root, `home-${++homes}`));
    sets = new WorktreeSets(worktrees, NO_WORKTREE_AGENTS);
    host = checkoutHost(worktrees, sets);
});

test('a folder of two repositories gets one folder with a worktree of each, which an agent may stand in, removed whole', async () => {
    const ports: string[] = [];
    const removed: string[] = [];
    worktrees.providePorts(async (_projectId, path) => {
        ports.push(path);

        return 4310;
    });
    worktrees.onRemoved((path) => removed.push(path));
    const set = await host.addSet(plain, { fresh: 'both' }, 'project-1');

    expect(set.path.endsWith(join('both', 'plain'))).toBe(true);
    expect(await readFile(join(set.path, 'api', 'api.md'), 'utf8')).toBe('api\n');
    expect(await readFile(join(set.path, 'web', 'web.md'), 'utf8')).toBe('web\n');
    expect((await gitIn(join(set.path, 'web'), ['branch', '--show-current'])).trim()).toBe('both');
    expect(await host.paths(plain)).toContain(set.path);
    expect(await checkCwd(plain, set.path, host.paths)).toBe(set.path);
    expect((await host.setOf(join(set.path, 'api')))?.path).toBe(set.path);

    await sets.remove(plain, set.path);

    // One port for the whole folder, and none for each repository in it.
    expect(ports).toEqual([set.path]);
    expect(removed).toContain(set.path);
    expect(await fileExists(set.path)).toBe(false);
    expect(await host.paths(plain)).toEqual([]);
    expect((await gitIn(join(plain, 'api'), ['worktree', 'list'])).trim().split('\n')).toHaveLength(1);
});

test('a repository with one beside it in its folder holds the other worktree inside its own, which counts as no work of it', async () => {
    const set = await host.addSet(rooted, { fresh: 'nested' }, 'project-1');
    const [own] = (await worktrees.list(rooted, { inspect: true })).filter((worktree) => worktree.branch === 'nested');

    expect(own?.path).toBe(set.path);
    expect(await readFile(join(set.path, 'lib', 'lib.md'), 'utf8')).toBe('lib\n');
    expect(own?.work).toMatchObject({ changed: 0, untracked: 0 });

    await writeFile(join(set.path, 'lib', 'new.md'), 'new\n');
    await expect(sets.remove(rooted, set.path)).rejects.toMatchObject({ code: 'worktree-has-work', message: expect.stringContaining('lib on nested') });

    await sets.remove(rooted, set.path, { force: true });
    expect(await fileExists(set.path)).toBe(false);
});

test('a branch that is taken in one repository makes nothing, and what was made before it is taken back', async () => {
    await gitIn(join(plain, 'web'), ['worktree', 'add', '--quiet', '-b', 'taken', join(root, 'by-hand')]);

    await expect(host.addSet(plain, { branch: 'taken' }, 'project-1')).rejects.toThrow();

    expect((await gitIn(join(plain, 'api'), ['worktree', 'list'])).trim().split('\n')).toHaveLength(1);
    expect(await readdir(join(root, `home-${homes}`, 'worktrees')).catch(() => [])).not.toContain('sets');
    await gitIn(join(plain, 'web'), ['worktree', 'remove', join(root, 'by-hand')]);
});

test('a fresh name that is a folder of a branch in one repository takes a suffix in all of them', async () => {
    await gitIn(join(plain, 'api'), ['branch', 'fix/lexer']);

    const set = await host.addSet(plain, { fresh: 'fix' }, 'project-1');

    expect(set.branch).toBe('fix-2');

    await sets.remove(plain, set.path);
    await gitIn(join(plain, 'api'), ['branch', '-D', 'fix/lexer']);
});

test('a folder with more repositories than the list carries makes no set rather than one without some of them', async () => {
    const capped = testWorktrees(join(root, `home-${++homes}`), async (folder) => ({ ...(await listRepos(folder)), truncated: true }));

    await expect(new WorktreeSets(capped, NO_WORKTREE_AGENTS).add(plain, { fresh: 'many' }, {})).rejects.toThrow('more than a worktree set takes');
});

test('a repository a person added beside the project folder gets a worktree beside the set folder, so ../name still reaches it', async () => {
    const shared = join(root, 'shared');
    await initRepo(shared, { 'shared.md': 'shared\n' });
    const outside = testWorktrees(join(root, `home-${++homes}`), (folder) => listRepos(folder, [shared]));
    const outsideSets = new WorktreeSets(outside, NO_WORKTREE_AGENTS);

    expect((await listRepos(plain, [shared])).repos.at(-1)).toEqual({ path: shared, label: 'shared', kind: 'nested', outside: true });

    const set = await outsideSets.add(plain, { fresh: 'wide' }, {});

    expect(await readFile(join(set.path, '..', 'shared', 'shared.md'), 'utf8')).toBe('shared\n');
    expect(set.members.map((member) => member.label)).toEqual(['api', 'web', 'shared']);

    // Another project that added the same repository made this one; it is no worktree of this project's.
    const elsewhere = await outside.add(shared, 'elsewhere', { madeBy: 'verb', projectId: 'project-2' });
    const paths = await checkoutHost(outside, outsideSets).paths(plain);

    expect(paths).toContain(set.members[2]?.path);
    expect(paths).not.toContain(elsewhere.worktree.path);

    await outside.remove(shared, elsewhere.worktree.path, { force: true });
    await outsideSets.remove(plain, set.path);
    expect(await fileExists(join(set.path, '..'))).toBe(false);
});

test('a set on a branch a worktree of the folder already has refuses and leaves that worktree and its work alone', async () => {
    const solo = await worktrees.add(rooted, 'solo');
    await writeFile(join(solo.worktree.path, 'draft.md'), 'draft\n');

    await expect(host.addSet(rooted, { branch: 'solo' }, 'project-1')).rejects.toMatchObject({ code: 'worktree-taken' });

    expect(await readFile(join(solo.worktree.path, 'draft.md'), 'utf8')).toBe('draft\n');
    await worktrees.remove(rooted, solo.worktree.path, { force: true });
});

test('a set whose folder already exists refuses before it makes anything, and the folder keeps what it held', async () => {
    const container = join(worktrees.checkoutFolder(), folderKey(plain), 'held');
    await mkdir(join(container, 'plain'), { recursive: true });
    await writeFile(join(container, 'plain', 'notes.md'), 'notes\n');

    await expect(host.addSet(plain, { branch: 'held' }, 'project-1')).rejects.toMatchObject({ code: 'worktree-taken' });

    expect(await readFile(join(container, 'plain', 'notes.md'), 'utf8')).toBe('notes\n');
    expect((await gitIn(join(plain, 'api'), ['worktree', 'list'])).trim().split('\n')).toHaveLength(1);
});

test('files an agent wrote beside the repositories of a set are work, so removing it without force refuses', async () => {
    const set = await host.addSet(plain, { fresh: 'loose' }, 'project-1');
    await mkdir(join(set.path, 'docs'));
    await writeFile(join(set.path, 'docs', 'plan.md'), 'plan\n');

    await expect(sets.remove(plain, set.path)).rejects.toMatchObject({ code: 'worktree-has-work', message: expect.stringContaining('1 file in loose') });
    expect(await readFile(join(set.path, 'docs', 'plan.md'), 'utf8')).toBe('plan\n');

    const listed = async (loose: boolean): Promise<unknown> => (await sets.list(plain, { loose })).find((entry) => entry.path === set.path)?.loose;
    expect(await listed(true)).toEqual({ files: 1, unreadable: [] });
    expect(await listed(false)).toBeUndefined();

    await sets.remove(plain, set.path, { force: true });
    expect(await fileExists(set.path)).toBe(false);
});

test('a repository git cannot read is named as left out of the set, and one of nothing else is refused', async () => {
    const partly = join(root, 'partly');
    await mkdir(join(partly, 'dead'), { recursive: true });
    await writeFile(join(partly, 'dead', '.git'), 'gitdir: /nowhere\n');
    const warn = spyOn(console, 'warn').mockImplementation(() => undefined);

    try {
        await expect(host.addSet(partly, { fresh: 'none' }, 'project-1')).rejects.toThrow('none of the repositories: dead');

        await initRepo(join(partly, 'live'), { 'live.md': 'live\n' });
        const set = await host.addSet(partly, { fresh: 'some' }, 'project-1');

        expect(set.skipped).toEqual(['dead']);
        expect(set.members.map((member) => member.label)).toEqual(['live']);

        await sets.remove(partly, set.path);
    } finally {
        warn.mockRestore();
    }
});

test('a member that cannot be read counts as work, so removing its set without force refuses', async () => {
    const broken = join(root, 'broken');
    await initRepo(join(broken, 'one'), { 'one.md': 'one\n' });
    await initRepo(join(broken, 'two'), { 'two.md': 'two\n' });
    const set = await host.addSet(broken, { fresh: 'unread' }, 'project-1');
    await rename(join(broken, 'two', '.git'), join(broken, 'two', '.git-away'));

    await expect(sets.remove(broken, set.path)).rejects.toMatchObject({ code: 'worktree-has-work', message: expect.stringContaining('could not be read') });

    await rename(join(broken, 'two', '.git-away'), join(broken, 'two', '.git'));
    await sets.remove(broken, set.path, { force: true });
});

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'a folder beside the repositories that cannot be read hides none of the files around it',
    async () => {
        const set = await host.addSet(plain, { fresh: 'locked' }, 'project-1');
        const locked = join(set.path, 'docs', 'cache');
        await mkdir(locked, { recursive: true });
        await chmod(locked, 0o000);

        try {
            await expect(sets.remove(plain, set.path)).rejects.toMatchObject({
                code: 'worktree-has-work',
                message: expect.stringContaining(`${locked} could not be read`)
            });

            await writeFile(join(set.path, 'docs', 'plan.md'), 'plan\n');
            await expect(sets.remove(plain, set.path)).rejects.toMatchObject({
                code: 'worktree-has-work',
                message: expect.stringContaining('1 file in locked')
            });
            expect(await readFile(join(set.path, 'api', 'api.md'), 'utf8')).toBe('api\n');
        } finally {
            await chmod(locked, 0o700);
        }

        await sets.remove(plain, set.path, { force: true });
        expect(await fileExists(set.path)).toBe(false);
    }
);

test('two repositories a person added under one name each get a folder of their own in the set', async () => {
    const added = [join(root, 'elsewhere', 'a', 'lib'), join(root, 'elsewhere', 'b', 'lib')];

    for (const path of added) {
        await initRepo(path, { 'from.md': path });
    }

    const outside = testWorktrees(join(root, `home-${++homes}`), (folder) => listRepos(folder, added));
    const outsideSets = new WorktreeSets(outside, NO_WORKTREE_AGENTS);

    const set = await outsideSets.add(plain, { fresh: 'twins' }, {});
    const twins = set.members.filter((member) => member.label === 'lib');

    expect(await Promise.all(twins.map((member) => readFile(join(member.path, 'from.md'), 'utf8')))).toEqual(added);

    await outsideSets.remove(plain, set.path);
    expect(await fileExists(join(set.path, '..'))).toBe(false);
});

test('an agent in a turn in a repository beside the set folder refuses the removal before anything goes', async () => {
    const near = join(root, 'near');
    await initRepo(near, { 'near.md': 'near\n' });
    let cwd = root;
    let working = true;
    const agents: WorktreeAgents = {
        in: (path) => (isWithin(path, cwd) ? [{ nodeId: 'terminal-1', working, live: working }] : []),
        stop: async () => {
            working = false;
        }
    };
    const outside = testWorktrees(join(root, `home-${++homes}`), (folder) => listRepos(folder, [near]), agents);
    const outsideSets = new WorktreeSets(outside, agents);
    const set = await outsideSets.add(plain, { fresh: 'busy' }, {});
    cwd = join(set.path, '..', 'near');

    await expect(outsideSets.remove(plain, set.path)).rejects.toMatchObject({ code: 'agent-working' });
    expect(await fileExists(join(set.path, 'api', 'api.md'))).toBe(true);

    await outsideSets.remove(plain, set.path, { stopAgent: true });
    expect(await fileExists(join(set.path, '..'))).toBe(false);
});
