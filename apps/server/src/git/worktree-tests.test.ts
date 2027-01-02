import { beforeEach, describe, expect, test } from 'bun:test';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tempHomes } from '../temp-home-test-helpers.ts';
import { WorktreeTestStore, type TestLaunch, type WorktreeFiles, type WorktreeTestsOptions } from './worktree-tests.ts';

const LAUNCH: TestLaunch = { projectId: 'p1', launchId: 'run-tests', name: 'Unit tests' };

const newHome = tempHomes('ruimte-worktree-tests-');

let home: string;
let path: string;
let now: number;
let files: WorktreeFiles | null;
let commits: number;
let loose: boolean;
let owed: boolean;
let unapproved: boolean;
let store: WorktreeTestStore;

function options(): WorktreeTestsOptions {
    return {
        path: join(home, 'worktree-tests.json'),
        files: {
            read: async () => files,
            commitsSince: async () => commits,
            looseSubmodules: async () => loose,
            size: async () => ({ files: 7, added: 212, deleted: 48 })
        },
        owed: () => owed,
        unapproved: async () => unapproved,
        now: () => now
    };
}

/* A run on the files as they are, which ends with this exit code. */
async function run(exitCode: number | null, stopped = false): Promise<void> {
    const tested = await store.filesOf(path);
    store.running(path, LAUNCH);
    store.ended(path, LAUNCH, tested, { exitCode, stopped });
}

beforeEach(async () => {
    home = await newHome();
    path = join(home, 'worktrees', 'lexer');
    await mkdir(path, { recursive: true });
    now = 5_000;
    files = { commit: 'c1', tree: 't1' };
    commits = 0;
    loose = false;
    owed = true;
    unapproved = true;
    store = new WorktreeTestStore(options());
});

describe('the last result of a worktree', () => {
    test('names the launch, the exit code, the time and the commit, and outlives a restart', async () => {
        await run(1);
        store = new WorktreeTestStore(options());

        expect(await store.describe({ path })).toEqual({
            tests: { result: { launchId: 'run-tests', name: 'Unit tests', exitCode: 1, endedAt: 5_000, commit: 'c1', changed: false } },
            size: { files: 7, added: 212, deleted: 48 }
        });
    });

    test('a worktree nothing ran in has no result', async () => {
        expect((await store.describe({ path })).tests).toEqual({});
    });

    test('files that changed without a new commit make it an old one', async () => {
        await run(0);
        files = { commit: 'c1', tree: 't2' };

        const { result } = (await store.describe({ path })).tests;

        expect(result).toMatchObject({ commit: 'c1', changed: true });
        expect(result?.commitsSince).toBeUndefined();
    });

    test('counts the commits made since', async () => {
        await run(0);
        files = { commit: 'c3', tree: 't3' };
        commits = 2;

        expect((await store.describe({ path })).tests.result).toMatchObject({ commit: 'c1', changed: true, commitsSince: 2 });
    });

    test('loose work that was tested and then committed as it was is still tested', async () => {
        await run(0);
        files = { commit: 'c2', tree: 't1' };
        commits = 1;

        const { result } = (await store.describe({ path })).tests;

        expect(result).toMatchObject({ commit: 'c2', changed: false });
        expect(result?.commitsSince).toBeUndefined();
    });

    test('files git cannot read, or a submodule with loose changes, never pass for tested', async () => {
        await run(0);
        loose = true;
        expect((await store.describe({ path })).tests.result?.changed).toBe(true);
        expect((await store.describe({ path, work: { changed: 0, untracked: 0, ahead: 1 } })).tests.result?.changed).toBe(false);

        files = null;
        expect(await store.describe({ path })).toMatchObject({ tests: { result: { changed: true } } });
    });

    test('a run that was stopped or ended with its project leaves the result before it', async () => {
        await run(0);
        now = 9_000;
        await run(130, true);
        await run(null);

        expect((await store.describe({ path })).tests).toMatchObject({ result: { exitCode: 0, endedAt: 5_000 } });
        expect((await store.describe({ path })).tests.pending).toBeUndefined();
    });

    test('goes with the worktree, also when one is made again at the same path', async () => {
        await run(0);
        store.forget(path);
        expect((await new WorktreeTestStore(options()).describe({ path })).tests).toEqual({});

        await run(0);
        expect((await store.describe({ path, madeAt: 6_000 })).tests).toEqual({});

        await run(0);
        const other = join(home, 'worktrees', 'parser');
        await rm(path, { recursive: true });
        store.held(other, LAUNCH);
        expect((await new WorktreeTestStore(options()).describe({ path })).tests).toEqual({});
    });

    test('a run that ends after its worktree was removed keeps nothing', async () => {
        const tested = await store.filesOf(path);
        store.running(path, LAUNCH);
        store.forget(path);
        store.ended(path, LAUNCH, tested, { exitCode: 0, stopped: false });

        expect((await store.describe({ path })).tests).toEqual({});
    });

    test('a worktree whose folder is gone has neither tests nor a size', async () => {
        await run(0);
        const missing = { path, missing: true };

        expect(await store.describeAll([missing])).toEqual([missing]);
    });
});

describe('a run that is still to come', () => {
    test('a run going on stands beside the result before it, and is not kept over a restart', async () => {
        await run(0);
        store.running(path, LAUNCH);

        expect((await store.describe({ path })).tests).toMatchObject({
            pending: { state: 'running', launchId: 'run-tests', name: 'Unit tests' },
            result: { exitCode: 0 }
        });
        expect((await new WorktreeTestStore(options()).describe({ path })).tests.pending).toBeUndefined();
    });

    test('a run waits for its turn only while the machine still owes it', async () => {
        store.waiting(path, LAUNCH);
        expect((await store.describe({ path })).tests.pending?.state).toBe('waiting');

        owed = false;
        expect((await store.describe({ path })).tests.pending).toBeUndefined();

        owed = true;
        store.lapsed(path);
        expect((await store.describe({ path })).tests.pending).toBeUndefined();
    });

    test('a launch without its approval says so over a restart, until a person approves it or it runs', async () => {
        store.held(path, LAUNCH);
        store = new WorktreeTestStore(options());
        expect((await store.describe({ path })).tests.pending?.state).toBe('approval');

        unapproved = false;
        expect((await store.describe({ path })).tests.pending).toBeUndefined();

        unapproved = true;
        await run(0);
        expect((await store.describe({ path })).tests.pending).toBeUndefined();
    });

    test('every change is told once, an edit of the launch a worktree waits on too', () => {
        const heard: string[] = [];
        store.onChange((changed) => heard.push(changed));
        store.held(path, LAUNCH);
        store.launchesChanged('p2');
        store.launchesChanged('p1');
        store.lapsed(path);

        expect(heard).toEqual([path, path]);
    });
});
