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
        const refs = await git.refs(project, '.');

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

        const [newest] = await git.log(project, '.', { limit: 1 });

        expect(newest).toMatchObject({ hash: await head(), subject: 'Say bye', body: 'It is late.\n\nVery late.' });
        expect(newest!.refs).toContainEqual({ name: 'main', kind: 'local' });
        expect(newest!.refs).toContainEqual({ name: 'v1', kind: 'tag' });

        const tags = await git.tags(project, '.');

        // An annotated tag is an object of its own; an author asks which commit it stands on.
        expect(tags.map(({ name, commit }) => ({ name, commit })).sort((a, b) => a.name.localeCompare(b.name))).toEqual([
            { name: 'plain', commit: await head('topic') },
            { name: 'v1', commit: await head() }
        ]);
    });

    test('names every file from the project folder, in a repository below it and in one that starts above it', async () => {
        // The scan for repositories goes one folder down, so this is the deepest one it lists.
        const nested = join(project, 'nested');

        await initRepo(nested, { 'inner.md': 'In\n' });
        await writeFile(join(nested, 'inner.md'), 'Changed\n');

        expect((await git.repositories(project)).map(({ folder, root: top }) => ({ folder, root: top }))).toEqual([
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
        expect((await git.blob(packages, '.', '../notes.md', 'HEAD')).text).toBe('Hi\n');
    });

    test('narrows the log and a comparison to one path', async () => {
        await gitIn(project, ['checkout', '--quiet', 'topic']);
        await mkdir(join(project, 'docs'));
        await writeFile(join(project, 'docs', 'a.md'), 'A\n');
        await gitIn(project, ['add', 'docs']);
        await gitIn(project, ['commit', '--quiet', '--message', 'Write docs']);

        expect((await git.log(project, '.', { path: 'docs' })).map((commit) => commit.subject)).toEqual(['Write docs']);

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

        expect((await git.refs(project, '.')).map((ref) => ref.name)).toContain('origin/main');
        expect(await head()).toBe(before);
    });

    test('makes a worktree of a branch once, and answers the one it has after that', async () => {
        const place = { projectId: 'p1', folder: project };
        const made = await git.createWorktree(place, '.', 'feature', 'topic');
        const again = await git.createWorktree(place, '.', 'feature', undefined);

        expect(made.created).toBe(true);
        expect((await gitIn(made.worktree.path, ['rev-parse', 'HEAD'])).trim()).toBe(await head('topic'));
        expect(again).toMatchObject({ created: false, worktree: { path: made.worktree.path } });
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
