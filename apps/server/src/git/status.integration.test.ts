import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import * as fs from 'node:fs/promises';
import { readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GIT_STATUS_MAX_FILES, GitStatusSchema } from '@ruimte/contracts';
import { diffCommit, diffFile } from './diff.ts';
import { forgetBase, mergeBaseOf, readStatus } from './status.ts';
import { gitIn, initRepo, repoTemplate, type RepoTemplate } from './test-repo.ts';

let template: RepoTemplate;
let root: string;
let repo: string;

function git(args: string[], cwd: string = repo): Promise<string> {
    return gitIn(cwd, args);
}

function write(name: string, body: string): Promise<void> {
    return writeFile(join(repo, name), body);
}

beforeAll(async () => {
    template = await repoTemplate('ruimte-status', (dir) => initRepo(join(dir, 'repo'), { 'tracked.txt': 'one\ntwo\nthree\n' }));
});

afterAll(async () => {
    await template.dispose();
});

beforeEach(async () => {
    root = await template.copy();
    repo = join(root, 'repo');
    forgetBase();
});

afterEach(async () => {
    await rm(root, { recursive: true, force: true });
});

describe('readStatus', () => {
    test('an unrelated tracked edit preserves untracked counts without reading their content again', async () => {
        await write('cached-untracked.txt', 'one\ntwo\n');
        const absolute = join(repo, 'cached-untracked.txt');
        const metadata = await fs.lstat(absolute, { bigint: true });
        const changedAt = metadata.mtimeNs > metadata.ctimeNs ? metadata.mtimeNs : metadata.ctimeNs;
        const now = Number(changedAt / 1_000_000n) + 5000;
        const opens = spyOn(fs, 'open');

        try {
            const before = await readStatus(repo, now);
            await write('tracked.txt', 'changed\n');
            const after = await readStatus(repo, now);
            const untracked = { path: 'cached-untracked.txt', state: 'untracked' as const, status: '?', added: 2, deleted: 0, binary: false };
            expect(before.files).toContainEqual(untracked);
            expect(after.files).toContainEqual(untracked);
            expect(after.files).toContainEqual({ path: 'tracked.txt', state: 'unstaged', status: 'M', added: 1, deleted: 3, binary: false });
            expect(opens.mock.calls.filter(([path]) => path === absolute)).toHaveLength(1);
        } finally {
            opens.mockRestore();
        }
    });

    test('reading leaves the index alone, so a commit beside it never meets its lock', async () => {
        await write('tracked.txt', 'one\ntwo\nthree\nfour\n');
        const touched = new Date((await stat(join(repo, 'tracked.txt'))).mtimeMs + 2_000);
        await utimes(join(repo, 'tracked.txt'), touched, touched);
        const before = await stat(join(repo, '.git', 'index'));
        await readStatus(repo);
        const after = await stat(join(repo, '.git', 'index'));
        expect(after.mtimeMs).toBe(before.mtimeMs);
    });

    test('a folder outside a repository answers that it is not one', async () => {
        expect(await readStatus(root)).toMatchObject({ repo: false, root: null, branch: null, files: [] });
    });

    test('groups the files by state and counts what each side changed', async () => {
        await write('tracked.txt', 'one\ntwo\nthree\nfour\n');
        await git(['add', 'tracked.txt']);
        await write('tracked.txt', 'one\ntwo\nthree\nfour\nfive\n');
        await write('fresh.txt', 'a\nb\n');

        const status = await readStatus(repo);
        expect(status).toMatchObject({ repo: true, root: repo, branch: 'main', detached: false, upstream: null, ahead: 0, behind: 0, truncated: false });
        expect(status.files).toEqual([
            { path: 'tracked.txt', state: 'staged', status: 'M', added: 1, deleted: 0, binary: false },
            { path: 'tracked.txt', state: 'unstaged', status: 'M', added: 1, deleted: 0, binary: false },
            { path: 'fresh.txt', state: 'untracked', status: '?', added: 2, deleted: 0, binary: false }
        ]);
    });

    test('files staged and changed again since stay under the cap of the wire', async () => {
        const names = Array.from({ length: GIT_STATUS_MAX_FILES / 2 + 1 }, (_, i) => `file-${i}.txt`);
        await Promise.all(names.map((name) => write(name, 'one\n')));
        await git(['add', ...names]);
        await Promise.all(names.map((name) => write(name, 'one\ntwo\n')));

        const status = await readStatus(repo);
        expect(status.files).toHaveLength(GIT_STATUS_MAX_FILES);
        expect(status.truncated).toBe(true);
        expect(GitStatusSchema.safeParse(status).success).toBe(true);
    });

    test('an untracked file named like an option is counted and never read as one', async () => {
        await write('victim.txt', 'keep me\n');
        await git(['add', 'victim.txt']);
        await write('--output=victim.txt', 'a\n');

        const status = await readStatus(repo);
        expect(await readFile(join(repo, 'victim.txt'), 'utf8')).toBe('keep me\n');
        expect(status.files).toContainEqual({ path: '--output=victim.txt', state: 'untracked', status: '?', added: 1, deleted: 0, binary: false });
    });

    test('the base is the branch the work is measured against, and the merge base is where it left', async () => {
        await git(['checkout', '-q', '-b', 'feature']);
        await write('tracked.txt', 'one\ntwo\nthree\nfour\n');
        await git(['commit', '-q', '-am', 'more']);

        const status = await readStatus(repo);
        expect(status.branch).toBe('feature');
        expect(status.base).toBe('main');
        const main = await git(['rev-parse', 'main']);
        expect(status.mergeBase).toBe(main.trim());
        expect(await mergeBaseOf(repo)).toBe(main.trim());
    });

    test('a linked worktree says so, and the main checkout does not', async () => {
        const linked = join(root, 'linked');
        await git(['worktree', 'add', '-q', '-b', 'side', linked]);

        expect((await readStatus(repo)).worktree).toBeUndefined();
        expect(await readStatus(linked)).toMatchObject({ branch: 'side', worktree: true });
    });
});

describe('diffFile', () => {
    test('an untracked file named like an option diffs as a file', async () => {
        await write('victim.txt', 'keep me\n');
        await write('--output=victim.txt', 'a\n');
        const diff = await diffFile(repo, '--output=victim.txt', { scope: 'worktree', staged: false, ignoreWhitespace: false }, null);
        expect(diff).toMatchObject({ added: 1, deleted: 0 });
        expect(await readFile(join(repo, 'victim.txt'), 'utf8')).toBe('keep me\n');
    });

    test('a commit named like an option is never read as one', async () => {
        await write('victim.txt', 'keep me\n');
        const options = { scope: 'commit' as const, commit: '--output=victim.txt', staged: false, ignoreWhitespace: false };
        await diffFile(repo, 'tracked.txt', options, null).catch(() => undefined);
        await diffCommit(repo, '--output=victim.txt').catch(() => undefined);
        expect(await readFile(join(repo, 'victim.txt'), 'utf8')).toBe('keep me\n');
    });
});
