import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { chmod, lstat, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileExists } from '@adecore/utils/fs';
import { MachineHome } from '../disk/machine-home.ts';
import { IgnoredCopies } from './ignored-copies.ts';
import { gitIn, initRepo, NO_WORKTREE_AGENTS, testWorktrees } from './test-repo.ts';
import { WorktreeSets } from './worktree-sets.ts';
import type { Worktrees } from './worktrees.ts';

const PERSON = { madeBy: 'client', projectId: 'app' } as const;

let root: string;
let app: string;
let several: string;
let home: string;
let homes = 0;
let worktrees: Worktrees;
let copies: IgnoredCopies;

function open(): IgnoredCopies {
    return new IgnoredCopies({
        path: join(home, 'worktree-files.json'),
        folderOf: (projectId) => ({ app, several })[projectId] ?? null,
        repos: (folder) => worktrees.repos(folder),
        checkoutOf: (folder) => worktrees.checkoutOf(folder),
        machineHome: new MachineHome(home)
    });
}

beforeAll(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'ruimte-ignored-copies-')));
    app = join(root, 'app');
    await initRepo(app, { '.gitignore': '.env*\n*.local.json\nlinked\nnode_modules/\n', 'readme.md': 'app\n' });
    await writeFile(join(app, '.env'), 'KEY=1\n');
    await chmod(join(app, '.env'), 0o600);
    await mkdir(join(app, 'config'));
    await writeFile(join(app, 'config', 'dev.local.json'), '{}\n');
    await writeFile(join(app, 'notes.txt'), 'not ignored\n');
    await mkdir(join(app, 'node_modules'));
    await writeFile(join(app, 'node_modules', 'left-pad.js'), '');
    await writeFile(join(root, 'secret'), 'outside\n');
    await symlink(join(root, 'secret'), join(app, '.env.link'));
    await mkdir(join(root, 'elsewhere'));
    await writeFile(join(root, 'elsewhere', 'key.local.json'), 'outside\n');
    await symlink(join(root, 'elsewhere'), join(app, 'linked'));

    several = join(root, 'several');
    await initRepo(join(several, 'api'), { '.gitignore': '.env\n' });
    await initRepo(join(several, 'web'), { '.gitignore': '.env\n' });
    await writeFile(join(several, 'api', '.env'), 'API=1\n');
    await writeFile(join(several, 'web', '.env'), 'WEB=1\n');
});

afterAll(async () => {
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
});

beforeEach(() => {
    home = join(root, `home-${++homes}`);
    worktrees = testWorktrees(home);
    copies = open();
    worktrees.provideFiles((worktree) => copies.copyInto(worktree));
});

test('without a choice a new worktree gets nothing, and the list offers what git ignores', async () => {
    const { worktree, uncopied } = await worktrees.add(app, 'plain', PERSON);

    expect(uncopied).toBeUndefined();
    expect(await fileExists(join(worktree.path, '.env'))).toBe(false);

    const read = await copies.read('app');

    expect(read.choice).toBeNull();
    expect(read.files.map((file) => [file.path, file.link])).toEqual([
        ['.env', false],
        ['.env.link', true],
        ['config/dev.local.json', false],
        ['linked', true]
    ]);
});

test('every new worktree gets the chosen files with their permissions, also one an agent asks for from its own worktree', async () => {
    copies.save('app', { files: ['.env', 'config/dev.local.json', '.env.gone'], peers: false });
    // The choice is on disk, so it holds after a restart.
    copies = open();

    const first = await worktrees.add(app, 'chosen', PERSON);

    expect(first.uncopied).toBeUndefined();
    expect(await readFile(join(first.worktree.path, '.env'), 'utf8')).toBe('KEY=1\n');
    expect((await lstat(join(first.worktree.path, '.env'))).mode & 0o777).toBe(0o600);
    expect(await readFile(join(first.worktree.path, 'config', 'dev.local.json'), 'utf8')).toBe('{}\n');

    // The agent changed its own copy; the next worktree still gets the project's.
    await writeFile(join(first.worktree.path, '.env'), 'KEY=agent\n');
    const child = await worktrees.addFresh(first.worktree.path, 'child', { madeBy: 'verb', projectId: 'app' });

    expect(await readFile(join(child.worktree.path, '.env'), 'utf8')).toBe('KEY=1\n');

    // A client that names no project still asks in the project's folder.
    const unnamed = await worktrees.add(app, 'unnamed');

    expect(await fileExists(join(unnamed.worktree.path, '.env'))).toBe(true);
});

test('nothing in the worktree is overwritten, and a branch that already has one gets nothing', async () => {
    const { worktree } = await worktrees.add(app, 'kept', PERSON);
    await writeFile(join(worktree.path, '.env'), 'KEY=mine\n');
    copies.save('app', { files: ['.env', 'config/dev.local.json'], peers: false });

    expect((await worktrees.add(app, 'kept', PERSON)).created).toBe(false);
    expect(await fileExists(join(worktree.path, 'config'))).toBe(false);

    expect(await worktrees.copyFilesAgain(worktree.path, 'app')).toEqual([]);
    expect(await readFile(join(worktree.path, '.env'), 'utf8')).toBe('KEY=mine\n');
    expect(await fileExists(join(worktree.path, 'config', 'dev.local.json'))).toBe(true);
    await expect(worktrees.copyFilesAgain(app, 'app')).rejects.toMatchObject({ code: 'worktree-not-found' });
});

test('a link, a file behind one and a file git does not ignore stay out and are named, and the worktree stands', async () => {
    copies.save('app', { files: ['.env', '.env.link', 'linked/key.local.json', 'notes.txt'], peers: false });

    const { worktree, uncopied } = await worktrees.add(app, 'refused', PERSON);

    expect(uncopied?.map((file) => file.path).sort()).toEqual(['.env.link', 'linked/key.local.json', 'notes.txt']);
    expect(await fileExists(join(worktree.path, '.env'))).toBe(true);
    expect(await fileExists(join(worktree.path, 'linked'))).toBe(false);
    expect(await fileExists(join(worktree.path, 'notes.txt'))).toBe(false);
});

test('a branch that puts a link where a folder goes, or stopped ignoring the file, gets no copy through it', async () => {
    const { worktree: branch } = await worktrees.add(app, 'odd', PERSON);
    await symlink(join(root, 'elsewhere'), join(branch.path, 'config'));
    await writeFile(join(branch.path, '.gitignore'), '*.local.json\n');
    await gitIn(branch.path, ['add', '.']);
    await gitIn(branch.path, ['commit', '-q', '-m', 'odd']);
    copies.save('app', { files: ['.env', 'config/dev.local.json'], peers: false });

    const { worktree, uncopied } = await worktrees.add(app, 'odder', PERSON, { base: 'odd' });

    expect(uncopied?.map((file) => file.path).sort()).toEqual(['.env', 'config/dev.local.json']);
    expect(await fileExists(join(worktree.path, '.env'))).toBe(false);
    expect(await fileExists(join(root, 'elsewhere', 'dev.local.json'))).toBe(false);
});

test('a choice names files inside the project only', () => {
    for (const path of ['../secret', '/etc/hosts', 'a/../../secret', '.git/config', '.ruimte/private/project.json', '']) {
        expect(() => copies.save('app', { files: [path], peers: false })).toThrow('no file inside the project folder');
    }
});

describe('for work of another machine', () => {
    test('a worktree gets the files only once a person turned that on', async () => {
        copies.save('app', { files: ['.env'], peers: false });
        const agent = { madeBy: 'verb', projectId: 'app', untrusted: true } as const;
        const taken = await worktrees.addFresh(app, 'taken', PERSON, { beforeAdd: async () => undefined });
        const child = await worktrees.addFresh(app, 'peer-child', agent);

        expect(await fileExists(join(taken.worktree.path, '.env'))).toBe(false);
        expect(await fileExists(join(child.worktree.path, '.env'))).toBe(false);

        copies.save('app', { files: ['.env'], peers: true });

        expect(await fileExists(join((await worktrees.addFresh(app, 'peer-child', agent)).worktree.path, '.env'))).toBe(true);
    });
});

test('each member of a worktree set gets the files of its own repository', async () => {
    copies.save('several', { files: ['api/.env', 'web/.env'], peers: false });

    const set = await new WorktreeSets(worktrees, NO_WORKTREE_AGENTS).add(several, { fresh: 'both' }, { projectId: 'several' });

    expect(set.uncopied).toBeUndefined();
    expect(await readFile(join(set.path, 'api', '.env'), 'utf8')).toBe('API=1\n');
    expect(await readFile(join(set.path, 'web', '.env'), 'utf8')).toBe('WEB=1\n');
});
