import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { MachineHome } from '../disk/machine-home.ts';
import { Checkpoints } from './checkpoints.ts';
import { forgetBase } from './status.ts';
import { gitIn, initRepo, NO_WORKTREE_AGENTS, repoTemplate, type RepoTemplate } from './test-repo.ts';
import { gitWorktreeFiles, WorktreeTestStore, type TestLaunch } from './worktree-tests.ts';
import { Worktrees } from './worktrees.ts';

const LAUNCH: TestLaunch = { projectId: 'p1', launchId: 'run-tests', name: 'Unit tests' };

let template: RepoTemplate;
let root: string;
let repo: string;
let worktrees: Worktrees;
let store: WorktreeTestStore;

beforeAll(async () => {
    template = await repoTemplate('ruimte-worktree-tests', async (dir) => initRepo(join(dir, 'repo'), { 'README.md': 'hi\n' }));
});

afterAll(async () => {
    await template.dispose();
});

beforeEach(async () => {
    forgetBase();
    root = await template.copy();
    repo = join(root, 'repo');
    worktrees = new Worktrees(join(root, 'home'), NO_WORKTREE_AGENTS, () => 1);
    store = new WorktreeTestStore({
        path: join(root, 'home', 'worktree-tests.json'),
        files: gitWorktreeFiles(new Checkpoints(join(root, 'home'), { stateWithin: async () => [] } as unknown as MachineHome)),
        owed: () => false,
        unapproved: async () => false,
        now: () => 2
    });
    worktrees.onRemoved((path) => store.forget(path));
});

afterEach(async () => {
    await rm(root, { recursive: true, force: true });
});

async function testsNow() {
    const [listed] = (await store.describeAll(await worktrees.list(repo, { inspect: true }))).filter((worktree) => worktree.branch === 'lexer');

    return listed!;
}

describe('what a run tested against the worktree as git has it now', () => {
    test('loose work, its commit, a later file and a later commit', async () => {
        const { worktree } = await worktrees.add(repo, 'lexer');
        await writeFile(join(worktree.path, 'lexer.txt'), 'one\ntwo\n');
        const tested = await store.filesOf(worktree.path);
        store.running(worktree.path, LAUNCH);
        store.ended(worktree.path, LAUNCH, tested, { exitCode: 0, stopped: false });

        expect(await testsNow()).toMatchObject({ size: { files: 1, added: 2, deleted: 0 }, tests: { result: { changed: false, commit: tested!.commit } } });

        await gitIn(worktree.path, ['add', '.']);
        await gitIn(worktree.path, ['commit', '--quiet', '--message', 'lexer']);
        const committed = await testsNow();
        expect(committed).toMatchObject({ size: { files: 1, added: 2, deleted: 0 }, tests: { result: { changed: false } } });
        expect(committed.tests?.result?.commit).not.toBe(tested!.commit);

        await writeFile(join(worktree.path, 'new.txt'), 'new\n');
        const loose = await testsNow();
        expect(loose).toMatchObject({ size: { files: 2, added: 3, deleted: 0 }, tests: { result: { changed: true, commitsSince: 1 } } });

        await gitIn(worktree.path, ['add', '.']);
        await gitIn(worktree.path, ['commit', '--quiet', '--message', 'more']);
        expect((await testsNow()).tests?.result).toMatchObject({ changed: true, commitsSince: 2, commit: tested!.commit });
    });

    test('removing the worktree takes its result along', async () => {
        const { worktree } = await worktrees.add(repo, 'lexer');
        const tested = await store.filesOf(worktree.path);
        store.running(worktree.path, LAUNCH);
        store.ended(worktree.path, LAUNCH, tested, { exitCode: 0, stopped: false });
        await worktrees.remove(repo, worktree.path);
        await worktrees.add(repo, 'lexer');

        expect((await testsNow()).tests).toEqual({});
    });
});
