import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listRefs } from './refs.ts';
import { gitIn, initRepo } from './test-repo.ts';

let root: string;

beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'ruimte-list-refs-')));
});

afterEach(async () => {
    await rm(root, { recursive: true, force: true });
});

test('more local branches than the list holds leave the remote ones in it', async () => {
    const repo = join(root, 'repo');
    await initRepo(repo, { 'a.txt': 'one\n' });
    const head = (await gitIn(repo, ['rev-parse', 'HEAD'])).trim();
    const refs = ['refs/remotes/origin/main', ...Array.from({ length: 250 }, (_, i) => `refs/heads/topic-${i}`)];
    // One file write instead of a process per branch.
    await writeFile(join(repo, '.git', 'packed-refs'), refs.map((ref) => `${head} ${ref}\n`).join(''));

    const listed = (await listRefs(repo)).refs;

    expect(listed.filter((ref) => ref.kind === 'remote').map((ref) => ref.name)).toEqual(['origin/main']);
    expect(listed.filter((ref) => ref.kind === 'local')).toHaveLength(200);
});
