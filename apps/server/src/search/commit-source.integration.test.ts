import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { gitIn, initRepo, repoSnapshots, type RepoSnapshots } from '../git/test-repo.ts';
import { CommitSource } from './commit-source.ts';
import type { SourceSearch } from './project-search.ts';

let snapshots: RepoSnapshots;
let repo: string;

beforeAll(async () => {
    snapshots = await repoSnapshots('commit-source');
    repo = join(snapshots.root, 'repo');
    await initRepo(repo, { 'a.ts': 'one\n' });
    await commit('feat: subtract refunds');
    await gitIn(repo, ['switch', '--quiet', '-c', 'side']);
    await commit('fix: count a missing refund');
    await gitIn(repo, ['switch', '--quiet', 'main']);
    await mkdir(join(snapshots.root, 'plain'));
    await initRepo(join(snapshots.root, 'other'), { 'b.ts': 'two\n' });
});

afterAll(async () => {
    await snapshots.dispose();
});

async function commit(subject: string): Promise<void> {
    await gitIn(repo, ['commit', '--quiet', '--allow-empty', '-m', subject]);
}

function searching(query: string): SourceSearch {
    return { projectId: 'p1', query, limit: 200, stopped: () => false };
}

function source(chats: ReadonlyMap<string, string[]> = new Map()): CommitSource {
    return new CommitSource({
        reposOf: async () => ['repo', 'other', 'plain'].map((label) => ({ path: join(snapshots.root, label), label })),
        chatsOf: async () => chats
    });
}

test('commits of every local branch are found by subject, with the chat they came from, and a folder that cannot be read is named', async () => {
    const head = (await gitIn(repo, ['rev-parse', 'HEAD'])).trim();
    const { hits, failed } = await source(new Map([[head, ['Order totals']]])).find(searching('REFUND'));

    expect(hits.map((hit) => hit.snippet).sort()).toEqual(['feat: subtract refunds', 'fix: count a missing refund']);
    expect(hits.find((hit) => hit.type === 'commit' && hit.hash === head)).toMatchObject({ cwd: repo, chats: ['Order totals'], matchLength: 6 });
    expect(failed).toEqual([{ title: 'plain', reason: expect.any(String) }]);
});

test('a commit is found by the start of its hash', async () => {
    const head = (await gitIn(repo, ['rev-parse', 'HEAD'])).trim();

    expect((await source().find(searching(head.slice(0, 8)))).hits).toMatchObject([{ hash: head, matchLength: 0 }]);
});

test('a commit made after a search is in the next one', async () => {
    const same = source();

    expect((await same.find(searching('brand new'))).hits).toHaveLength(0);
    await commit('chore: a brand new one');
    expect((await same.find(searching('brand new'))).hits).toHaveLength(1);
});
