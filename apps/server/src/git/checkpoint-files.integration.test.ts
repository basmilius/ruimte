import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileExists } from '@adecore/utils/fs';
import { MachineHome } from '../disk/machine-home.ts';
import { BundleStore, makeBundle } from './bundles.ts';
import { checkpointIndexFile, Checkpoints } from './checkpoints.ts';
import { diffCheckout, diffCommit } from './diff.ts';
import { toplevel } from './run.ts';
import { gitIn, initRepo, repoTemplate, type RepoTemplate } from './test-repo.ts';

// Real Git subprocesses on a loaded runner are not bound by the unit-test execution budget.
setDefaultTimeout(30_000);

let template: RepoTemplate;
let root: string;
let home: string;
let repo: string;
let checkpoints: Checkpoints;

beforeAll(async () => {
    template = await repoTemplate('ruimte-checkpoint-files', async (dir) => {
        const at = join(dir, 'repo');
        await mkdir(join(at, 'inside'), { recursive: true });
        await mkdir(join(at, 'outside'), { recursive: true });
        await writeFile(join(at, 'inside', 'near.txt'), 'near\n');
        await writeFile(join(at, 'outside', 'far.txt'), 'far\n');
        await initRepo(at, { '.gitignore': '*.local\n', 'kept.txt': 'kept\n', 'forced.local': 'forced\n', 'other.local': 'never tracked\n' });
        await gitIn(at, ['add', '--force', 'forced.local']);
        await gitIn(at, ['commit', '--quiet', '--message', 'force an ignored file in']);
    });
});

afterAll(async () => {
    await template.dispose();
});

beforeEach(async () => {
    root = await template.copy();
    home = join(root, 'home');
    repo = join(root, 'repo');
    checkpoints = new Checkpoints(home, new MachineHome(home));
});

afterEach(async () => {
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
});

async function take(): Promise<string> {
    const tree = await checkpoints.take(repo);
    expect(tree).not.toBeNull();

    return tree!;
}

async function pathsIn(tree: string): Promise<string[]> {
    return (await gitIn(repo, ['ls-tree', '-r', '--name-only', tree])).trim().split('\n');
}

async function headTree(): Promise<string> {
    return (await gitIn(repo, ['rev-parse', 'HEAD^{tree}'])).trim();
}

describe('a file that is tracked although it is ignored', () => {
    test('is in the tree of a clean checkout, and an ignored file beside it is not', async () => {
        expect(await take()).toBe(await headTree());
        expect(await take()).toBe(await headTree());
    });

    test('is followed when it changes and when it is deleted', async () => {
        const before = await take();
        await writeFile(join(repo, 'forced.local'), 'changed\n');
        expect((await checkpoints.diff(repo, before))?.files).toMatchObject([{ path: 'forced.local', kind: 'update', added: 1, deleted: 1 }]);

        await rm(join(repo, 'forced.local'));
        expect((await checkpoints.diff(repo, before))?.files).toMatchObject([{ path: 'forced.local', kind: 'delete' }]);
    });

    test('is out of the tree once the repository stops tracking it', async () => {
        await take();
        await gitIn(repo, ['rm', '--quiet', '--cached', 'forced.local']);
        expect(await pathsIn(await take())).not.toContain('forced.local');
    });

    test('is not deleted by the commit a bundle carries', async () => {
        await writeFile(join(repo, 'kept.txt'), 'changed\n');
        const { commit } = await makeBundle(new BundleStore(home), checkpoints, { path: repo, from: 'files', haves: [], name: 'work' });
        expect((await gitIn(repo, ['diff', '--name-only', 'HEAD', commit])).trim()).toBe('kept.txt');
    });
});

describe('a sparse checkout', () => {
    beforeEach(async () => {
        // The template's copy has new file times, and git leaves a file on disk while its index calls it changed.
        await gitIn(repo, ['update-index', '--refresh']);
        await gitIn(repo, ['sparse-checkout', 'set', 'inside']);
        expect(await fileExists(join(repo, 'outside'))).toBe(false);
    });

    test('keeps the files it leaves off the disk in every tree', async () => {
        expect(await take()).toBe(await headTree());
        expect(await take()).toBe(await headTree());
    });

    test('follows the folders it holds, also after a commit changed one it does not', async () => {
        await take();
        await gitIn(repo, ['sparse-checkout', 'disable']);
        await gitIn(repo, ['rm', '--quiet', 'outside/far.txt']);
        await gitIn(repo, ['commit', '--quiet', '--message', 'remove']);
        expect(await take()).toBe(await headTree());
    });

    test('does not delete them in the commit a bundle carries', async () => {
        await writeFile(join(repo, 'inside', 'near.txt'), 'changed\n');
        const { commit } = await makeBundle(new BundleStore(home), checkpoints, { path: repo, from: 'files', haves: [], name: 'work' });
        expect((await gitIn(repo, ['diff', '--name-only', 'HEAD', commit])).trim()).toBe('inside/near.txt');
    });

    test('downloads nothing in a partial clone, and works without its remote', async () => {
        const clone = join(root, 'partial');
        await gitIn(repo, ['config', 'uploadpack.allowFilter', 'true']);
        await gitIn(root, ['clone', '--quiet', '--filter=blob:none', '--sparse', pathToFileURL(repo).href, clone]);
        await gitIn(clone, ['remote', 'set-url', 'origin', pathToFileURL(join(root, 'gone')).href]);
        await writeFile(join(clone, 'kept.txt'), 'changed\n');

        const tree = await checkpoints.take(clone);
        expect((await gitIn(clone, ['diff', '--name-only', 'HEAD', tree!])).trim()).toBe('kept.txt');
        expect(await gitIn(clone, ['rev-list', '--objects', '--missing=print', 'HEAD'])).toContain('\n?');
    });

    test('gives a fork the file an agent made outside its folders', async () => {
        await mkdir(join(repo, 'outside'));
        await writeFile(join(repo, 'outside', 'made.txt'), 'made\n');
        await writeFile(join(repo, 'inside', 'near.txt'), 'changed\n');
        const tree = await take();
        expect(await pathsIn(tree)).toContain('outside/made.txt');
        expect((await diffCheckout(repo, null)).files?.map((file) => file.path).sort()).toEqual(['inside/near.txt', 'outside/made.txt']);

        const fork = join(root, 'fork');
        await gitIn(repo, ['worktree', 'add', '--quiet', '-b', 'fork', fork]);
        await checkpoints.restore(fork, tree);
        expect(await readdir(join(fork, 'outside'))).toEqual(['made.txt']);
        expect((await gitIn(fork, ['status', '--porcelain'])).trimEnd().split('\n').sort()).toEqual([' M inside/near.txt', '?? outside/made.txt']);
    });
});

describe('a repository inside the checkout', () => {
    test('without a commit leaves the diffs of the files around it readable', async () => {
        const before = await take();
        await mkdir(join(repo, 'inside', 'started'));
        await gitIn(join(repo, 'inside', 'started'), ['init', '--quiet', '--template=']);
        await writeFile(join(repo, 'inside', 'started', 'first.txt'), 'first\n');
        await writeFile(join(repo, 'inside', 'near.txt'), 'changed\n');

        expect((await checkpoints.diff(repo, before))?.files.map((file) => file.path)).toEqual(['inside/near.txt']);
        expect((await diffCheckout(repo, null)).files?.map((file) => file.path)).toEqual(['inside/near.txt']);
    });

    test('without a commit, started in a folder with tracked files, takes none of them out of the tree', async () => {
        await gitIn(join(repo, 'inside'), ['init', '--quiet', '--template=']);
        await writeFile(join(repo, 'inside', 'near.txt'), 'changed\n');
        await writeFile(join(repo, 'inside', 'new.txt'), 'new\n');
        await mkdir(join(repo, 'started'));
        await gitIn(join(repo, 'started'), ['init', '--quiet', '--template=']);
        await writeFile(join(repo, 'started', 'first.txt'), 'first\n');

        const { commit } = await makeBundle(new BundleStore(home), checkpoints, { path: repo, from: 'files', haves: [], name: 'work' });
        expect((await gitIn(repo, ['diff', '--name-status', 'HEAD', commit])).trim()).toBe('M\tinside/near.txt\nA\tinside/new.txt');
    });

    test('that is a submodule nobody initialized stays in the tree until its folder is deleted', async () => {
        await initRepo(join(root, 'module'), { 'm.txt': 'm\n' });
        await gitIn(repo, ['-c', 'protocol.file.allow=always', 'submodule', 'add', '--quiet', join(root, 'module'), 'module']);
        await gitIn(repo, ['commit', '--quiet', '--message', 'module']);
        await gitIn(repo, ['submodule', 'deinit', '--quiet', '--force', 'module']);

        expect(await take()).toBe(await headTree());
        await rm(join(repo, 'module'), { recursive: true });
        expect(await pathsIn(await take())).not.toContain('module');
    });

    test('shows the commit it moved to when the configuration hides submodules', async () => {
        const nested = join(repo, 'nested');
        await initRepo(nested, { 'n.txt': 'n\n' });
        await gitIn(repo, ['add', 'nested']);
        await gitIn(repo, ['commit', '--quiet', '--message', 'nested']);
        await gitIn(repo, ['config', 'diff.ignoreSubmodules', 'all']);
        const before = await take();
        await gitIn(nested, ['commit', '--quiet', '--allow-empty', '--message', 'next']);

        expect((await checkpoints.diff(repo, before))?.files).toMatchObject([{ path: 'nested', kind: 'update' }]);
        expect((await diffCheckout(repo, null)).files).toMatchObject([{ path: 'nested', kind: 'update' }]);
        await gitIn(repo, ['add', 'nested']);
        await gitIn(repo, ['commit', '--quiet', '--message', 'move nested']);
        expect((await diffCommit(repo, 'HEAD')).files).toMatchObject([{ path: 'nested', kind: 'update' }]);
    });
});

test('a lock left behind by a stopped machine does not end the checkpoints of a checkout', async () => {
    await take();
    const index = join(checkpoints.root, checkpointIndexFile(await toplevel(repo)));
    await writeFile(`${index}.lock`, '');
    await writeFile(join(repo, 'kept.txt'), 'changed\n');
    const tree = await take();
    expect(await gitIn(repo, ['show', `${tree}:kept.txt`])).toBe(await readFile(join(repo, 'kept.txt'), 'utf8'));
});
