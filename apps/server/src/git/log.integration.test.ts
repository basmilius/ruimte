import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { diffCommit, fileChange } from './diff.ts';
import { readCommit, readLog } from './log.ts';
import { gitIn } from './test-repo.ts';

let root: string;
let repo: string;

function run(args: string[], cwd: string = repo): Promise<string> {
    return gitIn(cwd, args);
}

// Built once for the file: every test here only reads the history, and each commit is two processes.
beforeAll(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'ruimte-log-')));
    repo = join(root, 'repo');
    await mkdir(repo);
    await run(['init', '--quiet', '--initial-branch=main']);
    for (let i = 1; i <= 5; i += 1) {
        await writeFile(join(repo, `file-${i}.txt`), `body ${i}\n`);
        await run(['add', '.']);
        await run(['commit', '--quiet', '--message', `commit ${i}`]);
    }
});

afterAll(async () => {
    await rm(root, { recursive: true, force: true });
});

describe('the log', () => {
    test('a page carries the newest commits and a cursor to the rest', async () => {
        const first = await readLog(repo, 2);
        expect(first.commits.map((commit) => commit.subject)).toEqual(['commit 5', 'commit 4']);
        expect(first.commits[0]?.author).toBe('Ada');
        expect(first.commits[0]?.refs).toContain('main');
        expect(first.cursor).not.toBeNull();

        const second = await readLog(repo, 2, first.cursor ?? undefined);
        expect(second.commits.map((commit) => commit.subject)).toEqual(['commit 3', 'commit 2']);

        const last = await readLog(repo, 2, second.cursor ?? undefined);
        expect(last.commits.map((commit) => commit.subject)).toEqual(['commit 1']);
        expect(last.cursor).toBeNull();
    });

    test('the pages after the first go on from where it started, whatever HEAD does meanwhile', async () => {
        const moving = join(root, 'moving');
        await mkdir(moving);
        await run(['init', '--quiet', '--initial-branch=main'], moving);
        for (const subject of ['one', 'two', 'three']) {
            await run(['commit', '--quiet', '--allow-empty', '--message', subject], moving);
        }
        const first = await readLog(moving, 1);
        await run(['commit', '--quiet', '--allow-empty', '--message', 'four'], moving);
        const second = await readLog(moving, 1, first.cursor!);
        await run(['reset', '--quiet', '--hard', 'HEAD~3'], moving);
        const third = await readLog(moving, 1, second.cursor!);
        expect([first, second, third].map((page) => page.commits[0]?.subject)).toEqual(['three', 'two', 'one']);
        expect(third.cursor).toBeNull();
    });

    test('a commit carries the rest of its message only when it is asked for', async () => {
        const told = join(root, 'told');
        await mkdir(told);
        await run(['init', '--quiet', '--initial-branch=main'], told);
        await run(['commit', '--quiet', '--allow-empty', '--message', 'one', '--message', 'Why.', '--message', 'Refs: #1'], told);
        await run(['commit', '--quiet', '--allow-empty', '--message', 'two'], told);
        expect((await readLog(told, 5, undefined, true)).commits.map((commit) => commit.body)).toEqual(['', 'Why.\n\nRefs: #1']);
        expect((await readLog(told, 1)).commits[0]).not.toHaveProperty('body');
    });

    test('a repository without a commit has an empty log', async () => {
        const empty = join(root, 'empty');
        await mkdir(empty);
        await run(['init', '--quiet', '--initial-branch=main'], empty);
        expect(await readLog(empty, 10)).toEqual({ commits: [], cursor: null });
    });

    test('a history git cannot read is a failure and not an empty log', async () => {
        const broken = join(root, 'broken');
        await mkdir(broken);
        await run(['init', '--quiet', '--initial-branch=main'], broken);
        await run(['commit', '--quiet', '--allow-empty', '--message', 'one'], broken);
        const head = (await run(['rev-parse', 'HEAD'], broken)).trim();
        await rm(join(broken, '.git', 'objects', head.slice(0, 2), head.slice(2)), { force: true });
        await expect(readLog(broken, 10)).rejects.toMatchObject({ code: 'git-failed' });
    });

    test('a commit carries the date it was committed beside the one it was written', async () => {
        const dated = join(root, 'dated');
        await mkdir(dated);
        await run(['init', '--quiet', '--initial-branch=main'], dated);
        await run(['commit', '--quiet', '--allow-empty', '--message', 'old work', '--date=@1700000000'], dated);
        const [commit] = (await readLog(dated, 1)).commits;
        expect(commit?.at).toBe(1700000000);
        expect(commit?.committedAt).toBeGreaterThan(1700000000);
    });
});

describe('a commit as a diff', () => {
    test('the whole commit answers its files, its counts and the row that names it', async () => {
        const head = (await run(['rev-parse', 'HEAD'])).trim();
        const diff = await diffCommit(repo, head);

        expect(diff.commit?.subject).toBe('commit 5');
        expect(diff.files?.map((file) => file.path)).toEqual(['file-5.txt']);
        expect(diff.added).toBe(1);
        expect(diff.files?.[0]?.diff).toContain('+body 5');
        expect(diff.files?.[0]?.kind).toBe('add');
    });

    test('the first commit is read against the empty tree', async () => {
        const first = (await run(['rev-list', '--max-parents=0', 'HEAD'])).trim();
        const diff = await diffCommit(repo, first);
        expect(diff.files?.map((file) => file.path)).toEqual(['file-1.txt']);
        expect(await readCommit(repo, first)).not.toBeNull();

        const file = await fileChange(repo, 'file-1.txt', { to: first, staged: false, ignoreWhitespace: false });
        expect(file).toMatchObject({ added: 1, deleted: 0, diff: expect.stringContaining('+body 1') });
        expect(file.omitted).toBeUndefined();
    });

    test('a file larger than a turn would store still shows its diff', async () => {
        await run(['checkout', '--quiet', '-b', 'large']);
        await writeFile(join(repo, 'large.md'), `${'a long line of prose in a readme '.repeat(40)}\n`.repeat(200));
        await run(['add', '.']);
        await run(['commit', '--quiet', '--message', 'large']);
        const head = (await run(['rev-parse', 'HEAD'])).trim();
        await run(['checkout', '--quiet', 'main']);

        const [file] = (await diffCommit(repo, head)).files ?? [];
        expect(file?.omitted).toBeUndefined();
        expect(file?.diff.length).toBeGreaterThan(128 * 1024);
    });
});
