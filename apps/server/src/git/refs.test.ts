import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseRefs, withOperationBranches, type Listed } from './refs.ts';
import { FIELD } from './run.ts';

test('a ref keeps its full name, which tells a remote branch from a local branch with a slash in its name', () => {
    const local = ['origin/main', '1700000000', ' ', 'abc', 'refs/heads/origin/main'].join(FIELD);
    const remote = ['origin/main', '1700000001', ' ', 'def', 'refs/remotes/origin/main'].join(FIELD);

    expect(parseRefs(local, 'local', new Map(), null)[0]?.fullName).toBe('refs/heads/origin/main');
    expect(parseRefs(remote, 'remote', new Map(), null)[0]?.fullName).toBe('refs/remotes/origin/main');
});

test("a remote's default-branch pointer is left out, also where git shortens it to the remote's name, and the branch it names is the default", () => {
    const lines = [
        ['origin', '1700000000', ' ', 'abc', 'refs/remotes/origin/HEAD'].join(FIELD),
        ['origin/main', '1700000000', ' ', 'abc', 'refs/remotes/origin/main'].join(FIELD)
    ].join('\n');
    const refs = parseRefs(lines, 'remote', new Map(), 'origin/main');

    expect(refs.map((ref) => ref.name)).toEqual(['origin/main']);
    expect(refs[0]?.isDefault).toBe(true);
});

test('a line from before the full name has none', () => {
    const line = ['main', '1700000000', '*', 'abc'].join(FIELD);

    expect(parseRefs(line, 'local', new Map(), 'main')[0]).not.toHaveProperty('fullName');
});

describe('withOperationBranches', () => {
    let root: string;

    beforeAll(async () => {
        root = await mkdtemp(join(tmpdir(), 'ruimte-refs-'));
    });

    afterAll(async () => {
        await rm(root, { recursive: true, force: true });
    });

    const detached = (path: string): Listed => ({ path, branch: null, head: 'abc', locked: false, prunable: false });

    test('a checkout that a rebase took off its branch is listed on that branch again', async () => {
        const main = join(root, 'main');
        await mkdir(join(main, '.git', 'rebase-merge'), { recursive: true });
        await writeFile(join(main, '.git', 'rebase-merge', 'head-name'), 'refs/heads/fix/lexer\n');

        expect((await withOperationBranches([detached(main)]))[0]?.branch).toBe('fix/lexer');
    });

    test('a linked worktree in a bisect is on the branch the bisect started from, and one started detached stays detached', async () => {
        const linked = join(root, 'linked');
        const gitDir = join(root, 'main', '.git', 'worktrees', 'linked');
        await mkdir(linked, { recursive: true });
        await mkdir(gitDir, { recursive: true });
        await writeFile(join(linked, '.git'), `gitdir: ${gitDir}\n`);
        await writeFile(join(gitDir, 'BISECT_START'), 'lexer\n');

        expect((await withOperationBranches([detached(linked)]))[0]?.branch).toBe('lexer');

        await writeFile(join(gitDir, 'BISECT_START'), `${'a'.repeat(40)}\n`);

        expect((await withOperationBranches([detached(linked)]))[0]?.branch).toBeNull();
    });
});
