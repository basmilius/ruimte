import { beforeEach, describe, expect, test } from 'bun:test';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileExists } from '@adecore/utils/fs';
import { discardPaths, stagePaths, unstagePaths } from './stage.ts';
import { forgetBase, readStatusAt } from './status.ts';
import { conflictOver, gitIn, initRepo, repoPerTest } from './test-repo.ts';

const currentRoot = repoPerTest('ruimte-stage', (dir) => initRepo(join(dir, 'repo'), { 'tracked.txt': 'one\n' }));
let repo: string;

function git(args: string[]): Promise<string> {
    return gitIn(repo, args);
}

function write(name: string, body: string): Promise<void> {
    return writeFile(join(repo, name), body);
}

async function statesOf(): Promise<string[]> {
    return (await readStatusAt(repo)).files.map((file) => `${file.path} ${file.state}`);
}

beforeEach(() => {
    repo = join(currentRoot(), 'repo');
    forgetBase();
});

describe('staging', () => {
    test('a change and an untracked file go into the index and come back out of it', async () => {
        await write('tracked.txt', 'one\ntwo\n');
        await write('fresh.txt', 'new\n');

        await stagePaths(repo, ['tracked.txt', 'fresh.txt']);
        expect(await statesOf()).toEqual(['fresh.txt staged', 'tracked.txt staged']);

        await unstagePaths(repo, ['tracked.txt', 'fresh.txt']);
        expect(await statesOf()).toEqual(['tracked.txt unstaged', 'fresh.txt untracked']);
    });

    test('a file that is gone is staged as the deletion it is', async () => {
        await rm(join(repo, 'tracked.txt'));
        await stagePaths(repo, ['tracked.txt']);
        expect((await readStatusAt(repo)).files).toMatchObject([{ path: 'tracked.txt', state: 'staged', status: 'D' }]);
    });

    test('a renamed file comes out of the index under both of its names', async () => {
        await git(['mv', 'tracked.txt', 'moved.txt']);
        await unstagePaths(repo, ['moved.txt']);

        expect(await statesOf()).toEqual(['tracked.txt unstaged', 'moved.txt untracked']);
        expect(await git(['diff', '--cached', '--name-only'])).toBe('');
    });
});

describe('discarding', () => {
    test('the working tree goes back to HEAD and the work is in a stash of its own', async () => {
        await write('tracked.txt', 'one\ntwo\n');

        const result = await discardPaths(repo, ['tracked.txt']);
        expect(result.stash).toMatch(/^ruimte-discard-/);
        expect(await readFile(join(repo, 'tracked.txt'), 'utf-8')).toBe('one\n');
        expect(await git(['stash', 'list', '--format=%gs'])).toContain(result.stash!);

        // And the stash is a way back, not a copy: popping it returns what was discarded.
        await git(['stash', 'pop']);
        expect(await readFile(join(repo, 'tracked.txt'), 'utf-8')).toBe('one\ntwo\n');
    });

    test('an untracked file goes into the stash too, so nothing is deleted for good', async () => {
        await write('fresh.txt', 'new\n');
        const result = await discardPaths(repo, ['fresh.txt']);
        expect(result.stash).not.toBeNull();
        expect(await statesOf()).toEqual([]);

        await git(['stash', 'pop']);
        expect(await readFile(join(repo, 'fresh.txt'), 'utf-8')).toBe('new\n');
    });

    test('a renamed file is back under its old name, and the stash holds the rename', async () => {
        await git(['mv', 'tracked.txt', 'moved.txt']);
        await write('moved.txt', 'one\ntwo\n');

        const result = await discardPaths(repo, ['moved.txt']);
        expect(result.stash).not.toBeNull();
        expect(await statesOf()).toEqual([]);
        expect(await readFile(join(repo, 'tracked.txt'), 'utf-8')).toBe('one\n');

        await git(['stash', 'pop']);
        expect(await readFile(join(repo, 'moved.txt'), 'utf-8')).toBe('one\ntwo\n');
        expect(await fileExists(join(repo, 'tracked.txt'))).toBe(false);
    });

    test('a new file at the old path of a renamed one stays as it is', async () => {
        await git(['mv', 'tracked.txt', 'moved.txt']);
        await write('tracked.txt', 'something else\n');

        expect((await discardPaths(repo, ['moved.txt'])).stash).not.toBeNull();
        expect(await readFile(join(repo, 'tracked.txt'), 'utf-8')).toBe('something else\n');
        expect(await fileExists(join(repo, 'moved.txt'))).toBe(false);
        expect(await statesOf()).toEqual(['tracked.txt unstaged']);
    });

    test('a staged deletion brings the file back, together with the rest of the selection', async () => {
        await git(['rm', '--quiet', 'tracked.txt']);
        await write('fresh.txt', 'new\n');

        const result = await discardPaths(repo, ['tracked.txt', 'fresh.txt']);
        expect(result.stash).not.toBeNull();
        expect(await readFile(join(repo, 'tracked.txt'), 'utf-8')).toBe('one\n');
        expect(await statesOf()).toEqual([]);

        await git(['stash', 'pop']);
        expect(await fileExists(join(repo, 'tracked.txt'))).toBe(false);
        expect(await readFile(join(repo, 'fresh.txt'), 'utf-8')).toBe('new\n');
    });

    test('a new file at the path of a staged deletion goes into the stash when the file comes back', async () => {
        await git(['rm', '--quiet', 'tracked.txt']);
        await write('tracked.txt', 'something else\n');

        expect((await discardPaths(repo, ['tracked.txt'])).stash).not.toBeNull();
        expect(await readFile(join(repo, 'tracked.txt'), 'utf-8')).toBe('one\n');
        expect(await statesOf()).toEqual([]);

        await git(['stash', 'pop']);
        expect(await readFile(join(repo, 'tracked.txt'), 'utf-8')).toBe('something else\n');
    });

    test('a discard beside a conflict is refused with what to do, and changes nothing', async () => {
        await write('second.txt', 'one\n');
        await git(['add', 'second.txt']);
        await git(['commit', '--quiet', '--message', 'second']);
        await conflictOver(repo, 'tracked.txt', 'ours\n', 'theirs\n');
        await git(['rm', '--quiet', 'second.txt']);
        const before = await statesOf();

        await expect(discardPaths(repo, ['second.txt'])).rejects.toMatchObject({
            code: 'merge-conflict',
            message: expect.stringContaining('resolve the conflicts')
        });
        expect(await statesOf()).toEqual(before);
    });

    test('a discard before the first commit is refused with what to do, and keeps the file', async () => {
        const unborn = join(currentRoot(), 'unborn');
        await mkdir(unborn);
        await gitIn(unborn, ['init', '--quiet', '--initial-branch=main']);
        await writeFile(join(unborn, 'fresh.txt'), 'new\n');

        await expect(discardPaths(unborn, ['fresh.txt'])).rejects.toMatchObject({ message: expect.stringContaining('commit something first') });
        expect(await readFile(join(unborn, 'fresh.txt'), 'utf-8')).toBe('new\n');
    });

    test('a path with nothing to discard leaves no stash behind', async () => {
        expect(await discardPaths(repo, ['tracked.txt'])).toEqual({ stash: null });
        expect(await git(['stash', 'list'])).toBe('');
    });
});
