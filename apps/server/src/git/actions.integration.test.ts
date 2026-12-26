import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { appendFile, chmod, cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { GitActionPayload, GitActionPhase } from '@ruimte/contracts';
import { GitActions } from './actions.ts';
import { readLog } from './log.ts';
import { listRefs } from './refs.ts';
import { forgetBase, readStatusAt } from './status.ts';
import { gitIn, initRepo, repoTemplate, type RepoTemplate } from './test-repo.ts';

let template: RepoTemplate;
let root: string;
let repo: string;
let remote: string;
let actions: GitActions;

function run(args: string[], cwd: string = repo): Promise<string> {
    return gitIn(cwd, args);
}

function write(name: string, body: string): Promise<void> {
    return writeFile(join(repo, name), body);
}

interface Progress {
    phases: GitActionPhase[];
    lines: string[];
}

async function act(payload: Omit<GitActionPayload, 'cwd' | 'actionId'> & { cwd?: string }, progress?: Progress) {
    return await actions.run({ cwd: repo, actionId: `action-${Math.random()}`, ...payload }, (phase, line) => {
        progress?.phases.push(phase);
        if (line !== '') {
            progress?.lines.push(line);
        }
    });
}

beforeAll(async () => {
    template = await repoTemplate('ruimte-actions', async (dir) => {
        await gitIn(dir, ['init', '--quiet', '--bare', '--initial-branch=main', join(dir, 'remote.git')]);
        await initRepo(join(dir, 'repo'), { 'one.txt': 'one\n' });
    });
});

afterAll(async () => {
    await template.dispose();
});

beforeEach(async () => {
    root = await template.copy();
    remote = join(root, 'remote.git');
    repo = join(root, 'repo');
    // Added per copy rather than in the template, so every test pushes to a bare repository of its own.
    await appendFile(
        join(repo, '.git', 'config'),
        `[remote "origin"]\n\turl = ${remote.replaceAll('\\', '/')}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`
    );
    actions = new GitActions();
    forgetBase();
});

afterEach(async () => {
    await rm(root, { recursive: true, force: true });
});

describe('branches', () => {
    test('a branch is created, renamed and deleted', async () => {
        await act({ kind: 'create-branch', name: 'feature' });
        expect((await listRefs(repo)).current).toBe('feature');

        await act({ kind: 'rename-branch', name: 'feature-2' });
        const refs = await listRefs(repo);
        expect(refs.current).toBe('feature-2');
        expect(refs.refs.map((ref) => ref.name)).toContain('main');

        await act({ kind: 'checkout', ref: 'main' });
        await act({ kind: 'delete-branch', ref: 'feature-2' });
        expect((await listRefs(repo)).refs.map((ref) => ref.name)).not.toContain('feature-2');
    });

    test('a branch with commits of its own only goes away with force', async () => {
        await act({ kind: 'create-branch', name: 'work' });
        await write('two.txt', 'two\n');
        await act({ kind: 'commit', subject: 'add two', stageAll: true });
        await act({ kind: 'checkout', ref: 'main' });

        await expect(act({ kind: 'delete-branch', ref: 'work' })).rejects.toThrow();
        await act({ kind: 'delete-branch', ref: 'work', force: true });
        expect((await listRefs(repo)).refs.map((ref) => ref.name)).not.toContain('work');
    });

    test('a dirty tree switches branch by parking its changes in a stash', async () => {
        await act({ kind: 'create-branch', name: 'other' });
        await act({ kind: 'checkout', ref: 'main' });
        await write('one.txt', 'changed\n');

        await act({ kind: 'checkout', ref: 'other', stash: true });
        expect((await listRefs(repo)).current).toBe('other');
        expect((await readStatusAt(repo)).files).toEqual([]);

        await act({ kind: 'stash-pop' });
        expect((await readStatusAt(repo)).files).toMatchObject([{ path: 'one.txt' }]);
    });

    test('a remote branch is checked out as a local one that follows it', async () => {
        await run(['push', '--quiet', 'origin', 'main']);
        await run(['branch', 'published']);
        await run(['push', '--quiet', 'origin', 'published']);
        await run(['branch', '--delete', 'published']);
        await run(['fetch', '--quiet', 'origin']);

        await act({ kind: 'checkout', ref: 'origin/published' });
        expect((await listRefs(repo)).current).toBe('published');
        expect((await readStatusAt(repo)).upstream).toBe('origin/published');
    });

    test('a ref or a name with a leading dash never reaches git as an option', async () => {
        await act({ kind: 'create-branch', name: 'other' });
        await act({ kind: 'checkout', ref: 'main' });
        await write('one.txt', 'changed\n');
        const progress: Progress = { phases: [], lines: [] };

        await expect(act({ kind: 'checkout', ref: '--force' }, progress)).rejects.toThrow(/dash/);
        await expect(act({ kind: 'merge', ref: '--abort' })).rejects.toThrow(/dash/);
        await expect(act({ kind: 'rebase', ref: `--exec=touch ${join(root, 'ran')}` })).rejects.toThrow(/dash/);
        await expect(act({ kind: 'stash-pop', ref: '--index' })).rejects.toThrow(/dash/);
        await expect(act({ kind: 'create-branch', name: '-f' })).rejects.toThrow(/dash/);
        await expect(act({ kind: 'create-branch', name: 'next', ref: '--orphan' })).rejects.toThrow(/dash/);
        await expect(act({ kind: 'rename-branch', name: '--force' })).rejects.toThrow(/dash/);
        await expect(act({ kind: 'delete-branch', ref: '--remotes' })).rejects.toThrow(/dash/);

        expect(progress.phases).toEqual([]);
        expect(await Bun.file(join(repo, 'one.txt')).text()).toBe('changed\n');
        expect(await Bun.file(join(root, 'ran')).exists()).toBe(false);
        expect((await listRefs(repo)).current).toBe('main');
    });

    test('a named stash and a rebase onto a branch still read their operand as a ref', async () => {
        await act({ kind: 'create-branch', name: 'base' });
        await write('two.txt', 'two\n');
        await act({ kind: 'commit', subject: 'add two', stageAll: true });
        await act({ kind: 'checkout', ref: 'main' });
        await act({ kind: 'rebase', ref: 'base' });
        expect(await Bun.file(join(repo, 'two.txt')).exists()).toBe(true);

        await write('one.txt', 'changed\n');
        await act({ kind: 'stash' });
        await act({ kind: 'stash-pop', ref: 'stash@{0}' });
        expect((await readStatusAt(repo)).files).toMatchObject([{ path: 'one.txt' }]);
    });
});

describe('a branch that shares its name with a tag', () => {
    /* One commit ahead of the tag, so a checkout or a merge of the wrong one shows. */
    async function branchBesideTag(): Promise<string> {
        await run(['tag', 'v2']);
        await run(['checkout', '--quiet', '-b', 'v2']);
        await write('two.txt', 'two\n');
        await act({ kind: 'commit', subject: 'add two', stageAll: true });
        await run(['checkout', '--quiet', 'main']);

        return (await listRefs(repo)).refs.find((ref) => ref.fullName === 'refs/heads/v2')!.name;
    }

    test('is checked out as the branch, under each name it goes by', async () => {
        const listed = await branchBesideTag();

        for (const ref of [listed, 'v2', 'refs/heads/v2']) {
            await act({ kind: 'checkout', ref: 'main' });
            const result = await act({ kind: 'checkout', ref });

            expect(result.summary).toBe('Now on v2.');
            expect(await readStatusAt(repo)).toMatchObject({ branch: 'v2', detached: false });
        }
    });

    test('is deleted by the name the list gives it, and the tag stays', async () => {
        const listed = await branchBesideTag();

        await act({ kind: 'delete-branch', ref: listed, force: true });
        expect(await run(['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/tags'])).toBe('refs/heads/main\nrefs/tags/v2\n');
    });

    test('is published under its own name', async () => {
        await branchBesideTag();
        await act({ kind: 'checkout', ref: 'v2' });

        expect((await act({ kind: 'publish' })).summary).toBe('Published v2 to origin.');
        expect(await run(['rev-parse', 'refs/heads/v2'], remote)).toBe(await run(['rev-parse', 'HEAD']));
    });

    test('a tag alone is still checked out as what it is', async () => {
        await run(['tag', 'v3']);
        await act({ kind: 'checkout', ref: 'v3' });

        expect((await readStatusAt(repo)).detached).toBe(true);
    });
});

describe('stashing', () => {
    test('the stash list names what can be popped', async () => {
        await write('one.txt', 'changed\n');
        await act({ kind: 'stash', subject: 'later' });
        const { stashes } = await listRefs(repo);

        expect(stashes[0]?.ref).toBe('stash@{0}');
        expect(stashes[0]?.message).toContain('later');
    });
});

describe('committing', () => {
    test('a commit stages everything when asked and answers the hash it wrote', async () => {
        await write('two.txt', 'two\n');
        const result = await act({ kind: 'commit', subject: 'feat: two', body: 'because', stageAll: true });

        expect(result.commit?.hash).toMatch(/^[0-9a-f]{40}$/);
        expect(result.summary).toContain('feat: two');
        const log = await readLog(repo, 5);
        expect(log.commits[0]?.subject).toBe('feat: two');
        expect((await readStatusAt(repo)).files).toHaveLength(0);
    });

    test('a commit that stages everything is refused while a file still conflicts', async () => {
        await act({ kind: 'create-branch', name: 'other' });
        await write('one.txt', 'theirs\n');
        await act({ kind: 'commit', subject: 'theirs', stageAll: true });
        await act({ kind: 'checkout', ref: 'main' });
        await write('one.txt', 'ours\n');
        await act({ kind: 'commit', subject: 'ours', stageAll: true });
        expect((await act({ kind: 'merge', ref: 'other' })).conflicts).toEqual(['one.txt']);
        const before = await run(['rev-parse', 'HEAD']);

        await expect(act({ kind: 'commit', subject: 'merged', stageAll: true })).rejects.toThrow('one.txt still conflicts. Resolve it before you commit.');
        expect(await run(['rev-parse', 'HEAD'])).toBe(before);
        expect((await readStatusAt(repo)).files).toMatchObject([{ path: 'one.txt', state: 'conflicted' }]);

        await write('one.txt', 'both\n');
        await run(['add', 'one.txt']);
        await act({ kind: 'commit', subject: 'merged', stageAll: true });
        expect((await readStatusAt(repo)).operation).toBeUndefined();
    });

    test('an amend with nothing staged rewords the last commit in place', async () => {
        const before = (await run(['rev-parse', 'HEAD'])).trim();
        const result = await act({ kind: 'commit', subject: 'feat: renamed', body: 'more words', amend: true });

        expect(result.commit?.hash).not.toBe(before);
        expect((await run(['rev-list', '--count', 'HEAD'])).trim()).toBe('1');
        expect(await run(['log', '-1', '--format=%B'])).toBe('feat: renamed\n\nmore words\n\n');
    });

    test('an amend in a repository without commits is refused', async () => {
        const empty = join(root, 'empty');
        await run(['init', '--quiet', '--initial-branch=main', empty], root);
        await writeFile(join(empty, 'one.txt'), 'one\n');
        await run(['add', '.'], empty);

        await expect(act({ cwd: empty, kind: 'commit', subject: 'first', amend: true })).rejects.toThrow('There is no commit to amend yet.');
        expect(await run(['rev-parse', '--verify', '--quiet', 'HEAD'], empty).catch(() => null)).toBeNull();
    });
});

describe('the remote', () => {
    test('a push without an upstream publishes the branch, and a pull takes the other side back', async () => {
        const progress: Progress = { phases: [], lines: [] };
        const published = await act({ kind: 'publish' }, progress);

        expect(published.summary).toContain('Published main');
        expect(progress.phases).toContain('push');
        expect(progress.phases).toContain('done');
        expect(await run(['rev-parse', 'HEAD'])).toBe(await run(['rev-parse', 'main'], remote));

        // A second checkout of the same remote is what a commit from elsewhere looks like.
        const other = join(root, 'other');
        await cp(repo, other, { recursive: true });
        await writeFile(join(other, 'three.txt'), 'three\n');
        await run(['add', '.'], other);
        await run(['commit', '--quiet', '--message', 'from elsewhere'], other);
        await run(['push', '--quiet'], other);

        await act({ kind: 'fetch' });
        expect((await readStatusAt(repo)).behind).toBe(1);
        await act({ kind: 'pull' });
        expect((await readStatusAt(repo)).behind).toBe(0);
        expect((await readLog(repo, 5)).commits[0]?.subject).toBe('from elsewhere');
    });

    test('a renamed branch is pushed under its new name, which it tracks from then on', async () => {
        await act({ kind: 'create-branch', name: 'old' });
        await act({ kind: 'publish' });
        await act({ kind: 'rename-branch', name: 'new' });
        await write('two.txt', 'two\n');

        const result = await act({ kind: 'commit-push', subject: 'add two', stageAll: true });
        expect(result.summary).toContain('Published new to origin.');
        expect(await readStatusAt(repo)).toMatchObject({ upstream: 'origin/new', ahead: 0 });

        await write('three.txt', 'three\n');
        await act({ kind: 'commit', subject: 'add three', stageAll: true });
        expect((await act({ kind: 'push' })).summary).toBe('Pushed new.');
        expect(await run(['rev-parse', 'new'], remote)).toBe(await run(['rev-parse', 'HEAD']));
    });

    test('a branch goes to an upstream of another name for a person who set push.default to upstream', async () => {
        await act({ kind: 'publish' });
        await run(['push', '--quiet', 'origin', 'main:refs/heads/team/feature']);
        await run(['config', 'push.default', 'upstream']);
        await run(['fetch', '--quiet']);
        await run(['checkout', '--quiet', '-b', 'feature', 'origin/team/feature']);
        await write('two.txt', 'two\n');
        await act({ kind: 'commit', subject: 'add two', stageAll: true });

        await act({ kind: 'push' });
        expect(await run(['rev-parse', 'team/feature'], remote)).toBe(await run(['rev-parse', 'HEAD']));
        expect(await run(['for-each-ref', '--format=%(refname:short)'], remote)).toBe('main\nteam/feature\n');
        expect(await readStatusAt(repo)).toMatchObject({ upstream: 'origin/team/feature', ahead: 0 });
    });

    test.each(['simple', 'current'])('a branch cut from the base never lands on it, with push.default %s', async (pushDefault) => {
        await act({ kind: 'publish' });
        const base = await run(['rev-parse', 'main'], remote);
        await run(['config', 'push.default', pushDefault]);
        await run(['checkout', '--quiet', '-b', 'feature', 'origin/main']);
        await write('two.txt', 'two\n');
        await act({ kind: 'commit', subject: 'add two', stageAll: true });

        await act({ kind: 'push' });
        expect(await run(['rev-parse', 'main'], remote)).toBe(base);
        expect(await run(['rev-parse', 'feature'], remote)).toBe(await run(['rev-parse', 'HEAD']));
    });

    test.each(['nothing', 'upstream', 'tracking'])('a branch that tracks a local one is not published with push.default %s', async (pushDefault) => {
        await act({ kind: 'publish' });
        await run(['checkout', '--quiet', '-b', 'feature', '--track', 'main']);
        await run(['config', 'push.default', pushDefault]);
        await write('two.txt', 'two\n');
        await act({ kind: 'commit', subject: 'add two', stageAll: true });

        await act({ kind: 'push' }).catch(() => null);
        expect(await run(['for-each-ref', '--format=%(refname:short)'], remote)).toBe('main\n');
        expect(await readStatusAt(repo)).toMatchObject({ upstream: 'main' });
    });

    test('nothing is pushed for a person who set push.default to nothing', async () => {
        await act({ kind: 'publish' });
        await run(['config', 'push.default', 'nothing']);
        await run(['checkout', '--quiet', '-b', 'feature', 'origin/main']);
        await write('two.txt', 'two\n');
        await act({ kind: 'commit', subject: 'add two', stageAll: true });

        await expect(act({ kind: 'push' })).rejects.toThrow('push.default');
        expect(await run(['for-each-ref', '--format=%(refname:short)'], remote)).toBe('main\n');
    });

    test('a branch pushed to a fork keeps following the base it was cut from', async () => {
        await act({ kind: 'publish' });
        await run(['init', '--quiet', '--bare', join(root, 'fork.git')]);
        await run(['remote', 'add', 'fork', join(root, 'fork.git')]);
        await run(['config', 'remote.pushDefault', 'fork']);
        await run(['checkout', '--quiet', '-b', 'feature', 'origin/main']);

        await act({ kind: 'push' });
        expect(await run(['rev-parse', 'feature'], join(root, 'fork.git'))).toBe(await run(['rev-parse', 'HEAD']));
        expect((await readStatusAt(repo)).upstream).toBe('origin/main');
    });

    test('a remote with a push refspec of its own gets what that refspec says', async () => {
        await act({ kind: 'publish' });
        await run(['config', 'remote.origin.push', 'HEAD:refs/for/main']);
        await run(['checkout', '--quiet', '-b', 'feature', 'origin/main']);
        await write('two.txt', 'two\n');
        await act({ kind: 'commit', subject: 'add two', stageAll: true });

        await act({ kind: 'push' });
        expect(await run(['for-each-ref', '--format=%(refname)'], remote)).toBe('refs/for/main\nrefs/heads/main\n');
    });

    test('a publish goes to the only remote whatever its name, or to the one the configuration names', async () => {
        await run(['remote', 'rename', 'origin', 'work']);
        expect((await act({ kind: 'publish' })).summary).toBe('Published main to work.');
        expect((await readStatusAt(repo)).upstream).toBe('work/main');

        await run(['init', '--quiet', '--bare', join(root, 'fork.git')]);
        await run(['remote', 'add', 'fork', join(root, 'fork.git')]);
        await act({ kind: 'create-branch', name: 'feature' });
        await expect(act({ kind: 'publish' })).rejects.toThrow(/several remotes and none is set/);

        await run(['config', 'remote.pushDefault', 'fork']);
        expect((await act({ kind: 'publish' })).summary).toBe('Published feature to fork.');
    });

    test('a publish without any remote says so', async () => {
        await run(['remote', 'remove', 'origin']);
        await expect(act({ kind: 'publish' })).rejects.toThrow('This repository has no remote to publish to.');
    });

    test('a commit and push does both and streams a phase for each', async () => {
        await act({ kind: 'publish' });
        await write('four.txt', 'four\n');
        const progress: Progress = { phases: [], lines: [] };
        const result = await act({ kind: 'commit-push', subject: 'feat: four', stageAll: true }, progress);

        expect(progress.phases).toEqual(expect.arrayContaining(['stage', 'commit', 'push', 'done']));
        expect(result.summary).toContain('feat: four');
        expect(await run(['rev-parse', 'HEAD'])).toBe(await run(['rev-parse', 'main'], remote));
    });

    test('a branch that moved on both sides asks how it comes together, and merges when told', async () => {
        await act({ kind: 'publish' });
        const other = join(root, 'other');
        await cp(repo, other, { recursive: true });
        await writeFile(join(other, 'one.txt'), 'from elsewhere\n');
        await run(['commit', '--quiet', '--all', '--message', 'from elsewhere'], other);
        await run(['push', '--quiet'], other);
        await write('one.txt', 'from here\n');
        await act({ kind: 'commit', subject: 'from here', stageAll: true });

        // Without a strategy the pull only fast-forwards, and says the two sides went their own way.
        await expect(act({ kind: 'pull' })).rejects.toThrow(/moved on/);

        // The remote's commits are in by now, so the two sides do stand apart when this one is canceled.
        const actions = new GitActions();
        const phases: string[] = [];
        const canceled = actions.run({ cwd: repo, actionId: 'pull-1', kind: 'pull' }, (phase) => {
            phases.push(phase);
            actions.cancel('pull-1');
        });
        await expect(canceled).rejects.toMatchObject({ code: 'git-failed', message: 'The action was canceled.' });
        expect(phases.at(-1)).toBe('failed');

        const merged = await act({ kind: 'pull', strategy: 'merge' });
        expect(merged.conflicts).toEqual(['one.txt']);
        expect((await readStatusAt(repo)).operation).toBe('merge');
    });

    test('a push a pre-push hook refused says the hook did it, with what the hook wrote', async () => {
        const hook = join(repo, '.git', 'hooks', 'pre-push');
        await mkdir(join(repo, '.git', 'hooks'), { recursive: true });
        await writeFile(hook, '#!/bin/sh\necho "lint failed" >&2\nexit 1\n');
        await chmod(hook, 0o755);

        await expect(act({ kind: 'publish' })).rejects.toThrow(/pre-push hook of this repository refused the push[\s\S]*lint failed/);
    });

    test('a push a hook of the remote refused names that hook', async () => {
        const hook = join(remote, 'hooks', 'pre-receive');
        await mkdir(join(remote, 'hooks'), { recursive: true });
        await writeFile(hook, '#!/bin/sh\nexit 1\n');
        await chmod(hook, 0o755);

        await expect(act({ kind: 'publish' })).rejects.toThrow(/The pre-receive hook of the remote refused the push/);
    });

    test('a failure carries what git wrote', async () => {
        const progress: Progress = { phases: [], lines: [] };
        await expect(act({ kind: 'merge', ref: 'nope' }, progress)).rejects.toThrow(/nope/);
        expect(progress.phases).toContain('failed');
    });
});
