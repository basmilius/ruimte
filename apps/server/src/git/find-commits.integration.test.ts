import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findCommits } from './find-commits.ts';
import { gitIn, initRepo } from './test-repo.ts';

let root: string;
let app: string;
let library: string;
let own: string;
let other: string;

// Built once for the file: every test only reads the history.
beforeAll(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'ruimte-find-commits-')));
    app = join(root, 'app');
    library = join(root, 'library');
    await initRepo(app, { 'app.txt': 'app\n' });
    await initRepo(library, { 'library.txt': 'library\n' });
    own = (await gitIn(app, ['rev-parse', 'HEAD'])).trim();
    other = (await gitIn(library, ['rev-parse', 'HEAD'])).trim();
});

afterAll(async () => {
    await rm(root, { recursive: true, force: true });
});

test('finds a commit by its short and its full hash, and leaves out what names none', async () => {
    const tree = (await gitIn(app, ['rev-parse', 'HEAD^{tree}'])).trim();

    expect(await findCommits(app, undefined, [own.slice(0, 9), '0123456789abcdef', own, tree])).toEqual([
        { hash: own.slice(0, 9), sha: own, subject: 'init', cwd: app },
        { hash: own, sha: own, subject: 'init', cwd: app }
    ]);
});

test('finds a commit of another repository of the project, and only when the project is named', async () => {
    expect(await findCommits(app, undefined, [other])).toEqual([]);
    expect(await findCommits(app, root, [other])).toEqual([{ hash: other, sha: other, subject: 'init', cwd: library }]);
});

test('answers nothing for a folder in no repository', async () => {
    expect(await findCommits(tmpdir(), undefined, [own])).toEqual([]);
});
