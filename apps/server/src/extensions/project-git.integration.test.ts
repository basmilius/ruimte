import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { chmod, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MachineHome } from '../disk/machine-home.ts';
import { GitStatusWatcher } from '../git/status-watcher.ts';
import { gitIn, initRepo, NO_WORKTREE_AGENTS, repoTemplate, type RepoTemplate } from '../git/test-repo.ts';
import { Worktrees } from '../git/worktrees.ts';
import { extensionProjectGit, type ExtensionGitPort } from './project-git.ts';
import { extensionFailureOf } from './refusal.ts';

let template: RepoTemplate;
let root: string;
let project: string;
let statuses: GitStatusWatcher;
let git: ExtensionGitPort;
const never = new AbortController().signal;

beforeAll(async () => {
    template = await repoTemplate('ruimte-extension-git', async (folder) => {
        const repo = join(folder, 'project');

        await initRepo(repo, { 'notes.md': 'Hi\n' });
        await gitIn(repo, ['checkout', '--quiet', '-b', 'topic']);
        await writeFile(join(repo, 'notes.md'), 'Hello\n');
        await gitIn(repo, ['commit', '--quiet', '--all', '--message', 'Say hello']);
        await gitIn(repo, ['checkout', '--quiet', 'main']);
        await initRepo(join(folder, 'other'), { 'other.md': 'Not of the project\n' });
    });
});

beforeEach(async () => {
    root = await template.copy();
    project = join(root, 'project');
    await mkdir(join(root, 'home'));

    const machineHome = new MachineHome(join(root, 'home'));

    statuses = new GitStatusWatcher();
    git = extensionProjectGit({ machineHome, statuses, worktrees: new Worktrees(join(root, 'home'), NO_WORKTREE_AGENTS) });
});

afterEach(async () => {
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
});

afterAll(() => template.dispose());

const head = async (ref = 'HEAD'): Promise<string> => (await gitIn(project, ['rev-parse', ref])).trim();

async function codeOf(work: Promise<unknown>): Promise<string | null> {
    return work.then(
        () => null,
        (e: unknown) => extensionFailureOf(e).code
    );
}

describe('the repository of a project as an extension reads it', () => {
    test('names its branches, a file as a commit holds it and what differs between two', async () => {
        const { refs, truncated } = await git.refs(project, '.');

        expect(truncated).toBe(false);
        expect(refs.map((ref) => ref.name).sort()).toEqual(['main', 'topic']);
        await writeFile(join(project, 'notes.md'), 'Not committed\n');
        expect(await git.blob(project, '.', 'notes.md', 'topic')).toMatchObject({ commit: await head('topic'), text: 'Hello\n' });
        expect(await codeOf(git.blob(project, '.', 'gone.md', 'HEAD'))).toBe('not-found');

        const compared = await git.compare(project, '.', 'main', 'topic', {});

        expect(compared).toMatchObject({ from: await head('main'), to: await head('topic'), onlyInFrom: { commits: [] } });
        expect(compared.onlyInTo.commits.map((commit) => commit.subject)).toEqual(['Say hello']);
        expect(compared.files.map((file) => file.path)).toEqual(['notes.md']);
    });

    test('tells a commit with its body and the names that point at it, and lists the tags', async () => {
        await writeFile(join(project, 'notes.md'), 'Bye\n');
        await gitIn(project, ['commit', '--quiet', '--all', '--message', 'Say bye', '--message', 'It is late.\n\nVery late.']);
        await gitIn(project, ['tag', 'plain', 'topic']);
        await gitIn(project, ['tag', '--annotate', '--message', 'The first', 'v1']);

        const { commits, truncated } = await git.log(project, '.', { limit: 1 });
        const [newest] = commits;

        expect(truncated).toBe(true);
        expect((await git.log(project, '.', { limit: 2 })).truncated).toBe(false);
        expect(newest).toMatchObject({ hash: await head(), subject: 'Say bye', body: 'It is late.\n\nVery late.' });
        expect(newest!.refs).toContainEqual({ name: 'main', kind: 'local' });
        expect(newest!.refs).toContainEqual({ name: 'v1', kind: 'tag' });

        const { tags, truncated: moreTags } = await git.tags(project, '.');

        expect(moreTags).toBe(false);
        // An annotated tag is an object of its own; an author asks which commit it stands on.
        expect(tags.map(({ name, commit }) => ({ name, commit })).sort((a, b) => a.name.localeCompare(b.name))).toEqual([
            { name: 'plain', commit: await head('topic') },
            { name: 'v1', commit: await head() }
        ]);
    });

    test('says when it leaves out branches or tags', async () => {
        const commit = await head();
        const names = Array.from({ length: 201 }, (_, index) => String(index).padStart(3, '0'));
        const refs = [...names.map((name) => `refs/heads/b${name}`), ...names.map((name) => `refs/tags/t${name}`)];

        // As git packs them, since making each with git costs a process.
        await writeFile(join(project, '.git', 'packed-refs'), `# pack-refs with: sorted \n${refs.map((ref) => `${commit} ${ref}\n`).join('')}`);

        const branches = await git.refs(project, '.');
        const tagged = await git.tags(project, '.');

        expect({ refs: branches.refs.length, truncated: branches.truncated }).toEqual({ refs: 200, truncated: true });
        expect({ tags: tagged.tags.length, truncated: tagged.truncated }).toEqual({ tags: 200, truncated: true });
    });

    test('says whether git.changed follows a status: not for a large repository, nor for one beside that of the project folder', async () => {
        // By a clock that stands still, so a slow machine makes no status slow.
        const still = extensionProjectGit({
            machineHome: new MachineHome(join(root, 'home')),
            statuses: new GitStatusWatcher(undefined, undefined, () => 0),
            worktrees: new Worktrees(join(root, 'home'), NO_WORKTREE_AGENTS)
        });
        const nested = join(project, 'nested');

        await initRepo(nested, { 'inner.md': 'In\n' });
        await writeFile(join(project, 'notes.md'), 'Staged\n');
        await gitIn(project, ['add', 'notes.md']);
        await writeFile(join(project, 'notes.md'), 'And more\n');

        const status = await still.status(project, '.');

        expect(status.live).toBe(true);
        expect(status.files.map(({ path, state }) => `${path} ${state}`).sort()).toEqual(['nested untracked', 'notes.md staged', 'notes.md unstaged']);
        expect(await still.status(project, 'nested')).toMatchObject({ repository: true, live: false });

        const large = join(root, 'large');
        const blob = (await gitIn(project, ['rev-parse', 'HEAD:notes.md'])).trim();
        const entries = Array.from({ length: 25_001 }, (_, index) => `100644 ${blob}\t${index}.md\n`);

        await initRepo(large, { 'notes.md': 'Hi\n' });
        Bun.spawnSync(['git', 'update-index', '--index-info'], { cwd: large, stdin: Buffer.from(entries.join('')) });

        expect(await still.status(large, '.')).toMatchObject({ repository: true, live: false, truncated: true });
    });

    test('judges the diff a client is about to open as it judges the one an extension reads', async () => {
        await writeFile(join(project, 'notes.md'), 'Changed\n');
        await writeFile(join(project, '.gitignore'), 'build.log\n');
        await writeFile(join(project, 'build.log'), 'Ignored\n');
        await mkdir(join(project, 'src'));
        await writeFile(join(project, 'src', 'new.ts'), 'export {};\n');

        expect(await git.checkDiff(project, '.', 'notes.md', false)).toEqual({ root: project, path: 'notes.md', conflicted: false });
        expect(await git.checkDiff(project, '.', 'src/new.ts', false)).toMatchObject({ path: 'src/new.ts' });
        expect(await codeOf(git.checkDiff(project, '.', 'src', false))).toBe('refused');

        for (const path of ['build.log', 'gone.md', '../other/other.md', '.git/config']) {
            const judged = await codeOf(git.checkDiff(project, '.', path, false));

            expect({ path, judged }).toEqual({ path, judged: await codeOf(git.diff(project, '.', path, false)) });
            expect(judged).not.toBeNull();
        }

        await gitIn(project, ['commit', '--quiet', '--all', '--message', 'Say changed']);
        await gitIn(project, ['merge', '--quiet', 'topic']).catch(() => undefined);

        expect(await git.checkDiff(project, '.', 'notes.md', false)).toMatchObject({ conflicted: true });
    });

    test('names every file from the project folder, in a repository below it and in one that starts above it', async () => {
        // The scan for repositories goes one folder down, so this is the deepest one it lists.
        const nested = join(project, 'nested');

        await initRepo(nested, { 'inner.md': 'In\n' });
        await writeFile(join(nested, 'inner.md'), 'Changed\n');

        expect((await git.repositories(project)).repositories.map(({ folder, root: top }) => ({ folder, root: top }))).toEqual([
            { folder: '.', root: '.' },
            { folder: 'nested', root: 'nested' }
        ]);
        expect((await git.status(project, 'nested')).files.map((file) => file.path)).toEqual(['nested/inner.md']);
        expect((await git.diff(project, 'nested', 'nested/inner.md', false)).path).toBe('nested/inner.md');
        expect(await codeOf(git.diff(project, 'nested', 'notes.md', false))).toBe('refused');

        const packages = join(project, 'packages');

        await mkdir(packages);
        await writeFile(join(project, 'notes.md'), 'Above\n');

        const above = await git.status(packages, '.');

        expect(above.root).toBe('..');
        expect(above.files.map((file) => file.path)).toContain('../notes.md');
        expect((await git.log(packages, '.', { path: '../notes.md' })).commits.map((commit) => commit.subject)).toHaveLength(1);
    });

    test('narrows the log and a comparison to one path', async () => {
        await gitIn(project, ['checkout', '--quiet', 'topic']);
        await mkdir(join(project, 'docs'));
        await writeFile(join(project, 'docs', 'a.md'), 'A\n');
        await gitIn(project, ['add', 'docs']);
        await gitIn(project, ['commit', '--quiet', '--message', 'Write docs']);

        expect((await git.log(project, '.', { path: 'docs' })).commits.map((commit) => commit.subject)).toEqual(['Write docs']);

        const compared = await git.compare(project, '.', 'main', 'topic', { path: 'docs' });

        expect(compared.files.map((file) => file.path)).toEqual(['docs/a.md']);
        expect(compared.onlyInTo.commits.map((commit) => commit.subject)).toEqual(['Write docs']);
    });
});

describe('the repository of a project as an extension changes it', () => {
    test('commits what is staged and nothing else, and leaves what is not', async () => {
        await writeFile(join(project, 'a.md'), 'A\n');
        await writeFile(join(project, 'b.md'), 'B\n');
        await git.stage(project, '.', ['a.md', 'b.md']);
        await git.unstage(project, '.', ['b.md']);

        const { hash } = await git.commit(project, '.', 'Add a', undefined, never);

        expect(hash).toBe(await head());
        expect(await gitIn(project, ['show', '--name-only', '--format=%s', 'HEAD'])).toBe('Add a\n\na.md\n');
        expect(await gitIn(project, ['status', '--porcelain'])).toBe('?? b.md\n');
        expect(await codeOf(git.commit(project, '.', 'Nothing', undefined, never))).toBe('refused');
    });

    test('commits the paths it is given as they are on disk, a new file too, and leaves the rest of the index as it was', async () => {
        await writeFile(join(project, 'staged.md'), 'Of the person\n');
        await git.stage(project, '.', ['staged.md']);
        await writeFile(join(project, 'notes.md'), 'Changed\n');
        await writeFile(join(project, 'new.md'), 'New\n');

        await git.commit(project, '.', 'Only these', ['notes.md', 'new.md'], never);

        expect(await gitIn(project, ['show', '--name-only', '--format=%s', 'HEAD'])).toBe('Only these\n\nnew.md\nnotes.md\n');
        expect(await gitIn(project, ['status', '--porcelain'])).toBe('A  staged.md\n');
    });

    test('commits nothing for paths without a change, in the middle of a merge, or with one path that is not there', async () => {
        await writeFile(join(project, 'new.md'), 'New\n');

        const before = await gitIn(project, ['status', '--porcelain']);
        const commit = await head();

        expect(await codeOf(git.commit(project, '.', 'Nothing', ['notes.md'], never))).toBe('refused');
        expect(await codeOf(git.commit(project, '.', 'One is gone', ['new.md', 'gone.md'], never))).toBe('refused');
        expect(await gitIn(project, ['status', '--porcelain'])).toBe(before);

        await gitIn(project, ['merge', '--quiet', '--no-ff', '--no-commit', 'topic']);

        expect(await codeOf(git.commit(project, '.', 'Half a merge', ['new.md'], never))).toBe('refused');
        expect(await head()).toBe(commit);
        expect(await gitIn(project, ['status', '--porcelain'])).toBe('M  notes.md\n?? new.md\n');
    });

    test.skipIf(process.platform === 'win32')('commits through the hooks of the repository, and commits nothing when one refuses', async () => {
        const hook = join(project, '.git', 'hooks', 'pre-commit');
        const before = await head();

        await writeFile(hook, '#!/bin/sh\necho "Run the linter first" >&2\nexit 1\n');
        await chmod(hook, 0o755);
        await writeFile(join(project, 'a.md'), 'A\n');
        await git.stage(project, '.', ['a.md']);

        await writeFile(join(project, 'new.md'), 'New\n');

        for (const paths of [undefined, ['new.md']]) {
            const failure = await git.commit(project, '.', 'Add a', paths, never).then(
                () => null,
                (e: unknown) => extensionFailureOf(e)
            );

            expect(failure).toMatchObject({ code: 'refused', message: expect.stringContaining('Run the linter first') });
        }

        expect(await head()).toBe(before);
        expect(await gitIn(project, ['status', '--porcelain'])).toBe('A  a.md\n?? new.md\n');
    });

    test('makes a branch without moving the checkout, and none over a branch that is there', async () => {
        expect(await git.createBranch(project, '.', 'next', 'topic')).toBe(await head('topic'));
        expect(await head('next')).toBe(await head('topic'));
        expect((await gitIn(project, ['branch', '--show-current'])).trim()).toBe('main');
        expect(await codeOf(git.createBranch(project, '.', 'topic', undefined))).toBe('exists');
        expect(await codeOf(git.createBranch(project, '.', 'later', 'gone'))).toBe('not-found');
        expect(await codeOf(git.createBranch(project, '.', '--force', undefined))).not.toBeNull();
    });

    test('fetches a new branch of the remote, and changes no local one', async () => {
        const before = await head();

        await gitIn(project, ['remote', 'add', 'origin', join(root, 'other')]);
        await git.fetch(project, '.', never);

        expect((await git.refs(project, '.')).refs.map((ref) => ref.name)).toContain('origin/main');
        expect(await head()).toBe(before);
    });

    test('makes a worktree of a branch once, and answers the one it has after that', async () => {
        const place = { projectId: 'p1', folder: project };
        const made = await git.createWorktree(place, '.', 'feature', 'topic');
        const again = await git.createWorktree(place, '.', 'feature', undefined);

        expect(made.created).toBe(true);
        expect((await gitIn(made.worktree.path, ['rev-parse', 'HEAD'])).trim()).toBe(await head('topic'));
        expect(again).toMatchObject({ created: false, repository: '.', worktree: { path: made.worktree.path } });
    });

    test('names the repository of a worktree it made as repositories does, whatever folder in it was given', async () => {
        const nested = join(project, 'nested');

        await initRepo(nested, { 'inner.md': 'In\n' });
        await mkdir(join(nested, 'docs'));

        const named = async (folder: string, repository: string): Promise<string> =>
            (await git.createWorktree({ projectId: 'p1', folder }, repository, 'feature', undefined)).repository;

        expect(await named(project, 'nested')).toBe('nested');
        expect(await named(project, 'nested/docs')).toBe('nested');
        // A project that is a folder of its repository names it by itself.
        expect(await named(join(nested, 'docs'), '.')).toBe('.');
    });

    test('reaches no repository outside the project folder, by its path or through a link, for any call', async () => {
        const other = await realpath(join(root, 'other'));

        await symlink(other, join(project, 'linked'));
        await writeFile(join(other, 'new.md'), 'New\n');

        const before = await gitIn(other, ['status', '--porcelain']);

        for (const repository of ['../other', other, 'linked']) {
            const calls = {
                status: () => git.status(project, repository),
                log: () => git.log(project, repository, {}),
                refs: () => git.refs(project, repository),
                tags: () => git.tags(project, repository),
                blob: () => git.blob(project, repository, 'other.md', 'HEAD'),
                compare: () => git.compare(project, repository, 'main', 'main', { tips: true }),
                stage: () => git.stage(project, repository, ['new.md']),
                unstage: () => git.unstage(project, repository, ['new.md']),
                commit: () => git.commit(project, repository, 'New', ['new.md'], never),
                createBranch: () => git.createBranch(project, repository, 'mine', undefined),
                fetch: () => git.fetch(project, repository, never),
                createWorktree: () => git.createWorktree({ projectId: 'p1', folder: project }, repository, 'mine', undefined)
            };

            for (const [call, run] of Object.entries(calls)) {
                expect({ repository, call, code: await codeOf(run()) }).toEqual({ repository, call, code: 'outside-project' });
            }
        }

        expect(await gitIn(other, ['status', '--porcelain'])).toBe(before);
        expect((await gitIn(other, ['branch', '--format=%(refname:short)'])).trim()).toBe('main');
    });
});

describe('what git never hands an extension of the files it is kept from', () => {
    /* A repository above the project, with a secret in every place `files` refuses. */
    const seeded = async (): Promise<string> => {
        const folder = join(project, 'app');

        await mkdir(join(folder, '.ruimte', 'private'), { recursive: true });
        await mkdir(join(folder, 'docs'));
        await mkdir(join(project, '.ruimte'));
        await mkdir(join(project, 'beside'));
        await writeFile(join(project, '.gitignore'), '.env\n');
        await writeFile(join(folder, 'docs', 'a.md'), 'A\n');
        await writeFile(join(folder, '.ruimte', 'project.json'), 'app-state\n');
        await writeFile(join(project, '.ruimte', 'project.json'), 'root-state\n');
        await writeFile(join(project, 'beside', 'b.md'), 'beside\n');
        await gitIn(project, ['add', '--all']);
        await gitIn(project, ['commit', '--quiet', '--message', 'Seed']);

        await writeFile(join(folder, 'docs', 'a.md'), 'A secret-free line\n');
        await writeFile(join(folder, '.ruimte', 'project.json'), 'app-secret\n');
        await writeFile(join(folder, '.ruimte', 'private', 'project.json'), 'private-secret\n');
        await writeFile(join(folder, '.env'), 'env-secret\n');
        await writeFile(join(project, '.ruimte', 'project.json'), 'root-secret\n');
        await writeFile(join(project, 'beside', 'b.md'), 'beside-secret\n');
        await writeFile(join(project, 'beside', '.env'), 'beside-env-secret\n');
        await writeFile(join(project, 'beside', 'new.md'), 'beside-new-secret\n');

        return folder;
    };

    const CLOSED = [
        ['../.git/config', 'refused'],
        ['../.GIT/config', 'refused'],
        ['.ruimte/project.json', 'refused'],
        ['.Ruimte/project.json', 'refused'],
        ['.ruimte/private/project.json', 'refused'],
        ['../.ruimte/project.json', 'refused'],
        ['../beside/b.md', 'outside-project'],
        ['../beside/.env', 'outside-project'],
        ['../beside/new.md', 'outside-project']
    ] as const;

    test('a diff, a blob and every write to the index refuse a path `files` refuses, tracked or not', async () => {
        const folder = await seeded();
        const before = await gitIn(project, ['status', '--porcelain']);

        for (const [path, code] of CLOSED) {
            const calls = {
                diff: () => git.diff(folder, '.', path, false),
                staged: () => git.diff(folder, '.', path, true),
                blob: () => git.blob(folder, '.', path, 'HEAD'),
                stage: () => git.stage(folder, '.', [path]),
                unstage: () => git.unstage(folder, '.', [path]),
                commit: () => git.commit(folder, '.', 'Take it', [path], never)
            };

            for (const [call, run] of Object.entries(calls)) {
                expect({ path, call, code: await codeOf(run()) }).toEqual({ path, call, code });
            }
        }

        expect(await gitIn(project, ['status', '--porcelain'])).toBe(before);
    });

    test('an untracked file git ignores or that belongs to a repository inside is not given, a new one is', async () => {
        const folder = await seeded();
        const nested = join(folder, 'nested');

        await initRepo(nested, { '.gitignore': 'hidden\n' });
        await writeFile(join(nested, 'hidden'), 'nested-secret\n');
        await writeFile(join(folder, 'new.md'), 'New\n');

        expect(await codeOf(git.diff(folder, '.', '.env', false))).toBe('refused');
        expect(await codeOf(git.diff(folder, '.', 'nested/hidden', false))).toBe('refused');
        expect(await codeOf(git.diff(folder, 'nested', 'nested/hidden', false))).toBe('refused');
        expect(await codeOf(git.diff(folder, '.', 'gone.md', false))).toBe('not-found');
        expect(await git.diff(folder, '.', 'new.md', false)).toMatchObject({ path: 'new.md', added: 1, diff: expect.stringContaining('+New') });
        // A file the index does not have has nothing staged, whatever is on disk.
        expect(await git.diff(folder, '.', 'new.md', true)).toMatchObject({ added: 0, diff: '' });
    });

    test('a folder goes along without the state of Ruimte in it', async () => {
        const folder = await seeded();

        expect((await git.diff(folder, '.', '.', false)).diff).not.toContain('secret\n');

        await git.stage(folder, '.', ['.']);

        expect(await gitIn(project, ['diff', '--cached', '--name-only'])).toBe('app/docs/a.md\n');

        await gitIn(project, ['add', '--', 'app/.ruimte/project.json']);
        await git.unstage(folder, '.', ['.']);

        expect(await gitIn(project, ['diff', '--cached', '--name-only'])).toBe('app/.ruimte/project.json\n');

        await git.commit(folder, '.', 'The project', ['.'], never);

        expect(await gitIn(project, ['show', '--name-only', '--format=', 'HEAD'])).toBe('app/docs/a.md\n');
        expect(await gitIn(project, ['diff', '--cached', '--name-only'])).toBe('app/.ruimte/project.json\n');
    });

    test('a comparison names what it keeps back and leaves its contents out', async () => {
        const folder = await seeded();

        await gitIn(project, ['commit', '--quiet', '--all', '--message', 'Change it all']);

        const { files } = await git.compare(folder, '.', 'HEAD~1', 'HEAD', {});

        expect(files.map(({ path, diff }) => ({ path, told: diff !== '' }))).toEqual([
            { path: '../.ruimte/project.json', told: false },
            { path: '.ruimte/project.json', told: false },
            { path: 'docs/a.md', told: true },
            { path: '../beside/b.md', told: false }
        ]);
    });

    test('a staged rename does not carry the text of a file that is kept back', async () => {
        const folder = await seeded();
        const secret = `${Array.from({ length: 40 }, (_, line) => `line ${line}`).join('\n')}\n`;

        await writeFile(join(project, 'beside', 'b.md'), `${secret}outside-secret\n`);
        await gitIn(project, ['add', 'beside/b.md']);
        await gitIn(project, ['commit', '--quiet', '--message', 'Longer']);
        await gitIn(project, ['mv', 'beside/b.md', 'app/b.md']);
        await writeFile(join(folder, 'b.md'), secret);
        await gitIn(project, ['add', 'app/b.md']);

        expect((await git.diff(folder, '.', 'b.md', true)).diff).not.toContain('outside-secret');
    });

    test('unstaging a rename leaves the place in the index of an old path that is kept back', async () => {
        const folder = await seeded();

        await gitIn(project, ['mv', 'beside/b.md', 'app/b.md']);
        await gitIn(project, ['mv', 'app/.ruimte/project.json', 'app/taken.json']);
        await git.unstage(folder, '.', ['b.md', 'taken.json']);

        const staged = await gitIn(project, ['diff', '--cached', '--name-status', '--no-renames']);

        expect(staged.trim().split('\n')).toEqual(['D\tapp/.ruimte/project.json', 'D\tbeside/b.md']);
    });

    test('a folder of the project that is a link reaches nothing it is kept from', async () => {
        const folder = await seeded();

        await symlink(join(folder, '.ruimte'), join(folder, 'state'), 'junction');
        await symlink(join(project, 'beside'), join(folder, 'next'), 'junction');

        expect(await codeOf(git.diff(folder, '.', 'state/private/project.json', false))).toBe('refused');
        expect(await codeOf(git.diff(folder, '.', 'next/new.md', false))).toBe('outside-project');
    });
});
