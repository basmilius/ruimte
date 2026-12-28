import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { chmod, mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { fileExists } from '@adecore/utils/fs';
import type { Worktree } from '@ruimte/contracts';
import { MachineHome } from '../disk/machine-home.ts';
import type { SessionEvent } from '../wire.ts';
import { checkpointIndexFile, Checkpoints } from './checkpoints.ts';
import * as runner from './run.ts';
import { forgetBase } from './status.ts';
import { gitIn, initRepo, repoSnapshots, type RepoSnapshots, NO_WORKTREE_AGENTS } from './test-repo.ts';
import { Worktrees } from './worktrees.ts';

let snapshots: RepoSnapshots;
let madeLexer: Worktree;
let root: string;
let repo: string;
let home: string;
let worktrees: Worktrees;

function git(args: string[]): Promise<string> {
    return gitIn(repo, args);
}

async function branchList(): Promise<string[]> {
    return (await git(['for-each-ref', '--format=%(refname:short)', 'refs/heads'])).split('\n').filter(Boolean).sort();
}

/* Writes a file into the worktree just before git is asked to remove it, the gap between the count and the removal. */
function writeBeforeRemoval(path: string): { spy: ReturnType<typeof spyOn>; reached(): boolean } {
    const runGit = runner.runGit;
    let reached = false;
    const spy = spyOn(runner, 'runGit').mockImplementation(async (args, cwd, options) => {
        if (args[0] === 'worktree' && args[1] === 'remove') {
            reached = true;
            await writeFile(join(path, 'late.md'), 'late');
        }
        return runGit(args, cwd, options);
    });
    return { spy, reached: () => reached };
}

/* A post-checkout hook, which git runs once the worktree stands. */
async function onCheckout(...lines: string[]): Promise<void> {
    await writeFile(join(repo, '.git', 'hooks', 'post-checkout'), ['#!/bin/sh', ...lines, ''].join('\n'), { mode: 0o755 });
}

/* The worktree most tests are about, as `worktrees.add(repo, 'lexer')` made it once for the file. */
async function lexer(): Promise<Worktree> {
    await snapshots.restore('lexer');
    return madeLexer;
}

beforeAll(async () => {
    snapshots = await repoSnapshots('ruimte-git');
    root = snapshots.root;
    repo = join(root, 'repo');
    home = join(root, 'home');
    await initRepo(repo, { 'README.md': 'hi', '.gitignore': 'build/\n' });
    await snapshots.take('main');
    madeLexer = (await new Worktrees(home, NO_WORKTREE_AGENTS, () => 1789999999).add(repo, 'lexer')).worktree;
    await snapshots.take('lexer');
});

afterAll(async () => {
    await snapshots.dispose();
});

beforeEach(async () => {
    forgetBase();
    await snapshots.restore('main');
    worktrees = new Worktrees(home, NO_WORKTREE_AGENTS, () => 1789999999);
});

describe('Worktrees', () => {
    test('chooses the port of a new worktree before anyone hears of it, and tells who keeps it that the worktree went', async () => {
        const asked: unknown[] = [];
        const heard: string[] = [];
        worktrees.providePorts(async (...ask) => {
            asked.push(ask);
            heard.push('port');

            return 4310;
        });
        worktrees.onRemoved((path) => heard.push(path));
        worktrees.subscribe('c1', () => heard.push('announced'));

        const { worktree } = await worktrees.add(repo, 'ports', { madeBy: 'client', projectId: 'p1' }, { port: 4310 });

        expect(worktree.port).toBe(4310);
        expect(asked).toEqual([['p1', worktree.path, 4310]]);
        expect(heard).toEqual(['port', 'announced']);

        await worktrees.remove(repo, worktree.path, { force: true });
        expect(heard).toContain(worktree.path);
    });

    test('adds a worktree for a new branch under the app data dir, lists it, answers the same one again, removes it', async () => {
        const added = await worktrees.add(repo, 'feature/x');
        expect(added.created).toBe(true);
        expect(added.worktree.branch).toBe('feature/x');
        expect(added.worktree.path.startsWith(join(root, 'home', 'worktrees'))).toBe(true);
        expect((await stat(join(added.worktree.path, 'README.md'))).isFile()).toBe(true);

        expect(await worktrees.list(repo)).toEqual([added.worktree]);
        expect(await worktrees.add(repo, 'feature/x')).toEqual({ worktree: added.worktree, created: false });

        expect(await worktrees.remove(repo, added.worktree.path)).toMatchObject({ branchDeleted: true });
        expect(await worktrees.list(repo)).toEqual([]);
        await expect(worktrees.remove(repo, added.worktree.path)).rejects.toMatchObject({ code: 'worktree-not-found' });
    });

    test('a new branch starts at the base it was given, a tag or a commit, and the register names it', async () => {
        const first = (await git(['rev-parse', 'HEAD'])).trim();
        await git(['tag', 'v1']);
        await writeFile(join(repo, 'later.txt'), 'later');
        await git(['add', '.']);
        await git(['commit', '-q', '-m', 'later']);

        const tagged = await worktrees.add(repo, 'from-tag', { madeBy: 'client' }, { base: 'v1' });
        expect((await gitIn(tagged.worktree.path, ['rev-parse', 'HEAD'])).trim()).toBe(first);
        expect(tagged.worktree.from).toEqual({ branch: 'main', commit: first });

        const onMain = await worktrees.add(repo, 'from-main', { madeBy: 'client' }, { base: 'main' });
        expect(onMain.worktree.from?.branch).toBe('main');
        expect(await fileExists(join(onMain.worktree.path, 'later.txt'))).toBe(true);
    });

    test('a base that is both a branch and a tag means the branch', async () => {
        await git(['tag', 'v2']);
        await git(['checkout', '--quiet', '-b', 'v2']);
        await writeFile(join(repo, 'later.txt'), 'later');
        await git(['add', '.']);
        await git(['commit', '-q', '-m', 'later']);
        const tip = (await git(['rev-parse', 'HEAD'])).trim();
        await git(['checkout', '--quiet', 'main']);

        // `heads/v2` is what the branch list calls it, since the tag took the short name.
        for (const base of ['v2', 'heads/v2', 'refs/heads/v2']) {
            const { worktree } = await worktrees.add(repo, `from-${base}`, { madeBy: 'client' }, { base });

            expect(worktree.from).toEqual({ branch: 'v2', commit: tip });
            expect((await gitIn(worktree.path, ['rev-parse', 'HEAD'])).trim()).toBe(tip);
        }
    });

    test('a base that is no ref makes nothing, and neither does a base for a branch that exists', async () => {
        await expect(worktrees.add(repo, 'nope', { madeBy: 'client' }, { base: 'no-such-ref' })).rejects.toMatchObject({ code: 'ref-not-found' });
        expect(await fileExists(join(home, 'worktrees'))).toBe(false);
        expect(await branchList()).toEqual(['main']);

        await git(['branch', 'old']);
        await expect(worktrees.add(repo, 'old', { madeBy: 'client' }, { base: 'main' })).rejects.toMatchObject({ code: 'branch-exists' });
        expect(await worktrees.list(repo)).toEqual([]);
    });

    test('after the worktree folder changes an old worktree stays listed and removable while a new one lands in the new folder', async () => {
        let elsewhere: string | null = null;
        worktrees = new Worktrees(
            home,
            NO_WORKTREE_AGENTS,
            () => 1789999999,
            () => elsewhere
        );
        const old = await lexer();
        elsewhere = join(root, 'wt');
        const fresh = await worktrees.add(repo, 'fresh');

        expect(old.path.startsWith(join(home, 'worktrees'))).toBe(true);
        expect(fresh.worktree.path.startsWith(join(await realpath(root), 'wt'))).toBe(true);
        expect((await worktrees.list(repo)).map((entry) => entry.branch).sort()).toEqual(['fresh', 'lexer']);
        expect((await worktrees.listedAndMade(repo)).made).toEqual(expect.arrayContaining([old.path, fresh.worktree.path]));

        await worktrees.remove(repo, old.path);
        await worktrees.remove(repo, fresh.worktree.path);
        expect(await worktrees.list(repo)).toEqual([]);
    });

    test('two clients asking for the same branch and base get one checkout', async () => {
        const [first, second] = await Promise.all([
            worktrees.add(repo, 'same', { madeBy: 'client' }, { base: 'main' }),
            worktrees.add(repo, 'same', { madeBy: 'client' }, { base: 'main' })
        ]);
        expect([first.created, second.created].sort()).toEqual([false, true]);
        expect(second.worktree.path).toBe(first.worktree.path);
        expect(await worktrees.list(repo)).toHaveLength(1);
    });

    test('two fresh worktrees asked for at once under one name get a branch and a folder each', async () => {
        const [{ worktree: first }, { worktree: second }] = await Promise.all([
            worktrees.addFresh(repo, 'claude', { madeBy: 'verb', nodeId: 'chat-a' }),
            worktrees.addFresh(repo, 'claude', { madeBy: 'verb', nodeId: 'chat-b' })
        ]);
        expect([first.branch, second.branch].sort()).toEqual(['claude', 'claude-2']);
        expect(first.path).not.toBe(second.path);
        expect(await branchList()).toEqual(['claude', 'claude-2', 'main']);
    });

    test('a named branch is taken again, except by an agent when its worktree was made for another node', async () => {
        const made = await worktrees.add(repo, 'shared', { madeBy: 'verb' });
        // Nobody claimed it yet, so an agent that names the branch lands in it.
        expect(await worktrees.add(repo, 'shared', { madeBy: 'verb' })).toEqual({ worktree: made.worktree, created: false });

        await worktrees.claim(repo, made.worktree.path, 'chat-a');
        await expect(worktrees.add(repo, 'shared', { madeBy: 'verb' })).rejects.toMatchObject({ code: 'worktree-taken' });
        await expect(worktrees.add(repo, 'shared', { madeBy: 'fork', nodeId: 'chat-b' })).rejects.toMatchObject({ code: 'worktree-taken' });
        expect((await worktrees.add(repo, 'shared', { madeBy: 'fork', nodeId: 'chat-a' })).created).toBe(false);
        // A person opens whichever worktree they like.
        expect((await worktrees.add(repo, 'shared')).created).toBe(false);
    });

    test('an agent that lands in a worktree a person made never becomes its owner', async () => {
        const made = await worktrees.add(repo, 'feature', { madeBy: 'client', projectId: 'project-1' });
        expect((await worktrees.add(repo, 'feature', { madeBy: 'verb', projectId: 'project-1' })).created).toBe(false);

        await worktrees.claim(repo, made.worktree.path, 'chat-a');
        expect((await worktrees.list(repo))[0]).not.toHaveProperty('nodeId');
    });

    test('the worktrees of agents are those made for a node; one a person made, or one with no node yet, is not', async () => {
        const agent = await worktrees.add(repo, 'agent-work', { madeBy: 'verb' });
        await worktrees.claim(repo, agent.worktree.path, 'chat-a');
        const { worktree: forked } = await worktrees.addFresh(repo, 'forked', { madeBy: 'fork', nodeId: 'chat-b' });
        const person = await worktrees.add(repo, 'by-hand', { madeBy: 'client', projectId: 'project-1' });
        await worktrees.claim(repo, person.worktree.path, 'chat-c');
        await worktrees.add(repo, 'unclaimed', { madeBy: 'verb' });

        const found = await worktrees.agentWorktrees(join(agent.worktree.path));

        expect(found?.main).toBe(await realpath(repo));
        expect(found?.paths.sort()).toEqual([agent.worktree.path, forked.path].sort());
        expect(await worktrees.agentWorktrees(root)).toBeNull();
    });

    test('two worktrees claimed at once each keep their node', async () => {
        const first = await worktrees.add(repo, 'first', { madeBy: 'verb' });
        const second = await worktrees.add(repo, 'second', { madeBy: 'verb' });

        await Promise.all([
            worktrees.registerOf(repo).update((records) => {
                records.set(first.worktree.path, { ...records.get(first.worktree.path)!, nodeId: 'chat-a' });
            }),
            worktrees.registerOf(repo).update((records) => {
                records.set(second.worktree.path, { ...records.get(second.worktree.path)!, nodeId: 'chat-b' });
            })
        ]);

        expect((await worktrees.list(repo)).map((entry) => entry.nodeId).sort()).toEqual(['chat-a', 'chat-b']);
    });

    test('a branch cut without a base from a checkout of work another machine sent is untrusted, and one cut from the project is not', async () => {
        const recorded = new Map<string, string>();
        const guarded = new Worktrees(
            home,
            NO_WORKTREE_AGENTS,
            () => 1,
            () => null,
            {
                branches: () => [...recorded.values()],
                folders: () => [...recorded.keys()],
                untrust: async (path, branch) => void recorded.set(path, branch)
            }
        );
        const sent = (await guarded.add(repo, 'ruimte/sent')).worktree;
        recorded.set(sent.path, sent.branch);
        await writeFile(join(sent.path, 'sent.md'), 'sent');
        await gitIn(sent.path, ['add', '.']);
        await gitIn(sent.path, ['commit', '-q', '-m', 'sent']);

        const { worktree: own } = await guarded.addFresh(repo, 'own', { madeBy: 'verb' });
        const { worktree: fresh } = await guarded.addFresh(sent.path, 'child', { madeBy: 'verb' });
        const named = await guarded.add(sent.path, 'fork', { madeBy: 'fork', nodeId: 'chat-a' });
        await gitIn(sent.path, ['checkout', '-q', '-b', 'elsewhere']);
        await gitIn(sent.path, ['commit', '-q', '--allow-empty', '-m', 'on a branch nobody wrote down']);
        const { worktree: switched } = await guarded.addFresh(sent.path, 'late', { madeBy: 'verb' });
        expect([...recorded.keys()]).toEqual([sent.path, fresh.path, named.worktree.path, switched.path]);

        // The person took the work in, so their own branch stands on the very commit the foreign one ends at.
        await git(['merge', '-q', '--ff-only', 'ruimte/sent']);
        await gitIn(own.path, ['merge', '-q', '--ff-only', 'main']);
        const { worktree: later } = await guarded.addFresh(repo, 'later', { madeBy: 'verb' });
        const { worktree: nested } = await guarded.addFresh(own.path, 'nested', { madeBy: 'verb' });
        expect(recorded.has(later.path)).toBe(false);
        expect(recorded.has(nested.path)).toBe(false);

        await git(['checkout', '-q', '--detach']);
        const { worktree: detached } = await guarded.addFresh(repo, 'detached', { madeBy: 'verb' });
        expect(recorded.has(detached.path)).toBe(true);
    });

    test('an existing branch gets a worktree without a new branch, and removing it leaves that branch alone', async () => {
        await git(['branch', 'existing']);
        const added = await worktrees.add(repo, 'existing');
        expect(added.created).toBe(true);
        expect((await worktrees.list(repo)).map((entry) => entry.branch)).toEqual(['existing']);

        expect(await worktrees.remove(repo, added.worktree.path)).toEqual({ branchDeleted: false });
        expect(await branchList()).toEqual(['existing', 'main']);
    });

    test('a folder outside a repository is refused', async () => {
        await expect(worktrees.add(root, 'x')).rejects.toMatchObject({ code: 'not-a-repo' });
    });

    test('the register holds the branch and commit the checkout was on, and a new daemon over the same home reads it', async () => {
        await git(['checkout', '--quiet', '-b', 'feature']);
        await git(['commit', '--quiet', '--allow-empty', '--message', 'on feature']);
        const head = (await git(['rev-parse', 'HEAD'])).trim();
        const added = await worktrees.add(repo, 'lexer', { madeBy: 'verb', projectId: 'project-1' });
        await worktrees.claim(repo, added.worktree.path, 'chat-lexer');

        const restarted = new Worktrees(home, NO_WORKTREE_AGENTS);
        expect(await restarted.list(repo)).toEqual([
            {
                path: added.worktree.path,
                branch: 'lexer',
                from: { branch: 'feature', commit: head },
                projectId: 'project-1',
                nodeId: 'chat-lexer',
                madeAt: 1789999999
            }
        ]);
        const file = restarted.registerOf(repo).file;
        expect(file.startsWith(join(home, 'worktrees', 'repo-'))).toBe(true);
        const onDisk = JSON.parse(await readFile(file, 'utf8'));
        expect(onDisk.worktrees[added.worktree.path]).toMatchObject({ madeBy: 'verb', branchMade: true });
    });

    test('a path inside a worktree names the same repository as the project folder', async () => {
        const added = await worktrees.add(repo, 'lexer');
        expect(await worktrees.list(added.worktree.path)).toEqual(await worktrees.list(repo));
    });

    test('inspecting counts changed files, untracked files one by one without the ignored ones, and commits the from branch lacks', async () => {
        const worktree = await lexer();
        await mkdir(join(worktree.path, 'src', 'deep'), { recursive: true });
        await writeFile(join(worktree.path, 'src', 'a.ts'), 'a');
        await writeFile(join(worktree.path, 'src', 'deep', 'b.ts'), 'b');
        await mkdir(join(worktree.path, 'build'));
        await writeFile(join(worktree.path, 'build', 'out.js'), 'ignored');
        await writeFile(join(worktree.path, 'README.md'), 'changed');
        await gitIn(worktree.path, ['commit', '--quiet', '--allow-empty', '--message', 'one']);

        const [listed] = await worktrees.list(repo, { inspect: true });
        expect(listed?.work).toEqual({ changed: 1, untracked: 2, ahead: 1 });
    });

    test('removing without force refuses an untracked file with the counts and leaves the folder', async () => {
        const worktree = await lexer();
        await writeFile(join(worktree.path, 'notes.md'), 'draft');

        const refused = worktrees.remove(repo, worktree.path);
        await expect(refused).rejects.toMatchObject({ code: 'worktree-has-work' });
        await expect(refused).rejects.toThrow('lexer holds 0 uncommitted files, 1 new file and 0 commits that main lacks');
        expect(await fileExists(join(worktree.path, 'notes.md'))).toBe(true);
        expect((await worktrees.list(repo)).map((entry) => entry.branch)).toEqual(['lexer']);
    });

    test('a file written after the count but before the removal is refused by git itself, with the fresh numbers', async () => {
        const worktree = await lexer();
        const late = writeBeforeRemoval(worktree.path);
        try {
            const refused = worktrees.remove(repo, worktree.path);
            await expect(refused).rejects.toMatchObject({ code: 'worktree-has-work' });
            await expect(refused).rejects.toThrow('lexer holds 0 uncommitted files, 1 new file and 0 commits that main lacks');
            expect(late.reached()).toBe(true);
            expect(await readFile(join(worktree.path, 'late.md'), 'utf8')).toBe('late');
        } finally {
            late.spy.mockRestore();
        }
    });

    test('force still removes a worktree that gained a file in that gap', async () => {
        const worktree = await lexer();
        const late = writeBeforeRemoval(worktree.path);
        try {
            await worktrees.remove(repo, worktree.path, { force: true });
            expect(late.reached()).toBe(true);
            expect(await fileExists(worktree.path)).toBe(false);
        } finally {
            late.spy.mockRestore();
        }
    });

    test('an agent in a turn in the worktree refuses the removal, and stopAgent stops it first', async () => {
        const stopped: string[] = [];
        let working = true;
        worktrees = new Worktrees(
            home,
            {
                in: () => [{ nodeId: 'chat-a', working, live: true }],
                stop: async (nodeId) => {
                    stopped.push(nodeId);
                    working = false;
                }
            },
            () => 1789999999
        );
        const worktree = await lexer();

        await expect(worktrees.remove(repo, worktree.path)).rejects.toMatchObject({ code: 'agent-working' });
        expect(stopped).toEqual([]);

        await worktrees.remove(repo, worktree.path, { stopAgent: true });
        expect(stopped).toEqual(['chat-a']);
        expect(await fileExists(worktree.path)).toBe(false);
    });

    test('with force the folder, the branch, the register entry and the checkpoint index all go, and the answer says where the branch was', async () => {
        const worktree = await lexer();
        await writeFile(join(worktree.path, 'work.md'), 'work');
        await gitIn(worktree.path, ['add', '.']);
        await gitIn(worktree.path, ['commit', '--quiet', '--message', 'work']);
        const tip = (await gitIn(worktree.path, ['rev-parse', 'HEAD'])).trim();
        await writeFile(join(worktree.path, 'more.md'), 'more');
        await new Checkpoints(home, new MachineHome(home)).take(worktree.path);
        const index = join(home, 'checkpoints', checkpointIndexFile(worktree.path));
        expect(await fileExists(index)).toBe(true);

        await expect(worktrees.remove(repo, worktree.path)).rejects.toMatchObject({ code: 'worktree-has-work' });
        expect(await worktrees.remove(repo, worktree.path, { force: true })).toEqual({ branchDeleted: true, branchCommit: tip });

        expect(await fileExists(worktree.path)).toBe(false);
        expect(await branchList()).toEqual(['main']);
        expect((await worktrees.registerOf(repo).read()).size).toBe(0);
        expect(await fileExists(index)).toBe(false);
    });

    test('a branch whose commits are merged into the from branch goes without force', async () => {
        const worktree = await lexer();
        await gitIn(worktree.path, ['commit', '--quiet', '--allow-empty', '--message', 'done']);
        await git(['merge', '--quiet', '--no-edit', '--no-ff', 'lexer']);

        const [listed] = await worktrees.list(repo, { inspect: true });
        expect(listed?.work).toEqual({ changed: 0, untracked: 0, ahead: 0, behind: 1 });
        expect(await worktrees.remove(repo, worktree.path)).toMatchObject({ branchDeleted: true });
        expect(await branchList()).toEqual(['main']);
    });

    test('a worktree whose folder was deleted by hand is missing, and removing it prunes it', async () => {
        const worktree = await lexer();
        await rm(worktree.path, { recursive: true, force: true });

        expect(await git(['worktree', 'list', '--porcelain'])).toContain('prunable');
        const [listed] = await worktrees.list(repo, { inspect: true });
        expect(listed).toMatchObject({ branch: 'lexer', missing: true, work: { changed: 0, untracked: 0, ahead: 0 } });

        expect(await worktrees.remove(repo, worktree.path)).toMatchObject({ branchDeleted: true });
        expect(await git(['worktree', 'list', '--porcelain'])).not.toContain(worktree.path);
        expect(await worktrees.list(repo)).toEqual([]);
    });

    test('a branch left behind by a worktree removed with git itself is listed as missing and only goes with force when it holds commits', async () => {
        const worktree = await lexer();
        await gitIn(worktree.path, ['commit', '--quiet', '--allow-empty', '--message', 'kept']);
        await git(['worktree', 'remove', worktree.path]);

        const [listed] = await worktrees.list(repo, { inspect: true });
        expect(listed).toMatchObject({ path: worktree.path, branch: 'lexer', missing: true, work: { ahead: 1 } });
        await expect(worktrees.remove(repo, worktree.path)).rejects.toMatchObject({ code: 'worktree-has-work' });
        expect(await worktrees.remove(repo, worktree.path, { force: true })).toMatchObject({ branchDeleted: true });
        expect(await worktrees.list(repo)).toEqual([]);
    });

    test('a locked worktree is refused without force and removed with it', async () => {
        const worktree = await lexer();
        await git(['worktree', 'lock', worktree.path]);

        expect((await worktrees.list(repo))[0]).toMatchObject({ locked: true });
        await expect(worktrees.remove(repo, worktree.path)).rejects.toMatchObject({ code: 'worktree-locked' });
        await worktrees.remove(repo, worktree.path, { force: true });
        expect(await fileExists(worktree.path)).toBe(false);
    });

    test('asked for some paths, answers only those, each with its work and as the whole list has it', async () => {
        const locked = await lexer();
        await writeFile(join(locked.path, 'draft.md'), 'draft');
        await git(['worktree', 'lock', locked.path]);
        const detached = (await worktrees.add(repo, 'detached')).worktree;
        await gitIn(detached.path, ['checkout', '--quiet', '--detach']);
        await gitIn(detached.path, ['commit', '--quiet', '--allow-empty', '--message', 'nowhere else']);
        const forgotten = (await worktrees.add(repo, 'forgotten')).worktree;
        await gitIn(forgotten.path, ['commit', '--quiet', '--allow-empty', '--message', 'work']);
        await git(['worktree', 'remove', '--force', forgotten.path]);

        const answered = async (...paths: string[]): Promise<Worktree[]> => await worktrees.list(repo, { inspect: true, paths });

        expect(await answered(locked.path)).toEqual([{ ...locked, locked: true, work: { changed: 0, untracked: 1, ahead: 0 } }]);
        expect(await answered(detached.path)).toEqual([{ ...detached, branch: '(detached)', work: { changed: 0, untracked: 0, ahead: 1 } }]);
        expect(await answered(forgotten.path)).toEqual([{ ...forgotten, missing: true, work: { changed: 0, untracked: 0, ahead: 1 } }]);
        expect(await answered(forgotten.path, locked.path, detached.path)).toEqual(await worktrees.list(repo, { inspect: true }));
        expect(await answered(join(root, 'nowhere'))).toEqual([]);
        expect(await answered()).toEqual([]);
    });

    test('a worktree git cannot count fails the question about it, and no question about another one', async () => {
        const broken = await lexer();
        const parser = (await worktrees.add(repo, 'parser')).worktree;
        await writeFile(join(repo, '.git', 'worktrees', 'lexer', 'index'), 'no index');

        await expect(worktrees.list(repo, { inspect: true, paths: [broken.path] })).rejects.toThrow('index');
        expect(await worktrees.list(repo, { inspect: true, paths: [parser.path] })).toMatchObject([{ path: parser.path, work: { changed: 0 } }]);
    });

    test('a worktree whose agent switched to another branch keeps both branches', async () => {
        const worktree = await lexer();
        await gitIn(worktree.path, ['checkout', '--quiet', '-b', 'other']);

        expect(await worktrees.remove(repo, worktree.path)).toEqual({ branchDeleted: false });
        expect(await branchList()).toEqual(['lexer', 'main', 'other']);
    });

    test('a merge that stopped on a conflict is work', async () => {
        const worktree = await lexer();
        await writeFile(join(worktree.path, 'README.md'), 'lexer');
        await gitIn(worktree.path, ['commit', '--quiet', '--all', '--message', 'lexer']);
        await writeFile(join(repo, 'README.md'), 'main');
        await git(['commit', '--quiet', '--all', '--message', 'main']);
        await gitIn(worktree.path, ['merge', 'main']).catch(() => undefined);

        const [listed] = await worktrees.list(repo, { inspect: true });
        expect(listed?.work).toMatchObject({ operation: 'merge' });
        await expect(worktrees.remove(repo, worktree.path)).rejects.toThrow('a merge stopped halfway');
    });

    test('every subscriber hears that the worktrees changed', async () => {
        const events: SessionEvent[] = [];
        const stop = worktrees.subscribe('client-1', (event) => events.push(event));
        const { worktree } = await worktrees.add(repo, 'lexer');
        await worktrees.remove(repo, worktree.path);
        stop();
        await worktrees.add(repo, 'parser');
        expect(events).toEqual([
            { event: 'git.worktrees', payload: { repo } },
            { event: 'git.worktrees', payload: { repo } }
        ]);
    });

    test('commits stay counted after the remote renamed its default branch and the branch the worktree came from is gone', async () => {
        const remote = join(root, 'remote');
        await initRepo(remote, { 'README.md': 'hi' });
        await gitIn(remote, ['branch', '-m', 'main', 'master']);
        await gitIn(root, ['clone', '--quiet', remote, 'clone']);
        repo = join(root, 'clone');

        try {
            await git(['checkout', '--quiet', '-b', 'start']);
            const { worktree } = await worktrees.add(repo, 'work');
            await gitIn(worktree.path, ['commit', '--quiet', '--allow-empty', '--message', 'work']);
            await git(['checkout', '--quiet', '--detach']);
            await git(['branch', '-D', 'start', 'master']);
            await gitIn(remote, ['branch', '-m', 'master', 'main']);
            await git(['-c', 'remote.origin.followRemoteHEAD=never', 'fetch', '--quiet', '--prune']);
            forgetBase();

            expect((await worktrees.list(repo, { inspect: true }))[0]?.work?.ahead).toBe(1);
            await expect(worktrees.remove(repo, worktree.path)).rejects.toMatchObject({
                code: 'worktree-has-work',
                message: expect.stringContaining('origin/main')
            });
            expect(await branchList()).toEqual(['work']);
        } finally {
            repo = join(root, 'repo');
        }
    });

    test('a base that disappears while it is remembered never reads as no commits', async () => {
        await git(['checkout', '--quiet', '-b', 'start']);
        const { worktree } = await worktrees.add(repo, 'work');
        await gitIn(worktree.path, ['commit', '--quiet', '--allow-empty', '--message', 'work']);
        await git(['checkout', '--quiet', '--detach']);
        await git(['branch', '-D', 'start']);
        expect((await worktrees.list(repo, { inspect: true }))[0]?.work?.ahead).toBe(1);

        await git(['branch', '-D', 'main']);
        await expect(worktrees.remove(repo, worktree.path)).rejects.toMatchObject({ code: 'worktree-has-work' });
        expect(await branchList()).toEqual(['work']);
    });

    test('a hook that fails after the checkout leaves no worktree and no branch, and says what it wrote', async () => {
        await onCheckout('echo "no git-lfs here" >&2', 'exit 2');

        await expect(worktrees.addFresh(repo, 'job', { madeBy: 'verb' })).rejects.toMatchObject({
            code: 'git-failed',
            message: expect.stringContaining('no git-lfs here')
        });
        await expect(worktrees.addFresh(repo, 'job', { madeBy: 'verb' })).rejects.toMatchObject({ code: 'git-failed' });
        expect(await worktrees.list(repo)).toEqual([]);
        expect(await branchList()).toEqual(['main']);

        await git(['branch', 'old']);
        await expect(worktrees.add(repo, 'old')).rejects.toMatchObject({ code: 'git-failed' });
        expect(await worktrees.list(repo)).toEqual([]);
        expect(await branchList()).toEqual(['main', 'old']);
    });

    test('a git that refuses the checkout takes the branch it made with it', async () => {
        const path = join(root, 'elsewhere', 'taken');
        await mkdir(path, { recursive: true });
        await writeFile(join(path, 'mine.md'), 'mine');

        await expect(worktrees.add(repo, 'taken', { madeBy: 'verb' }, { path })).rejects.toMatchObject({ code: 'git-failed' });
        expect(await branchList()).toEqual(['main']);
        expect(await readFile(join(path, 'mine.md'), 'utf8')).toBe('mine');
    });

    test.each(['theirs', 'mine'])('a checkout of %s another git put at the path in the meantime stays, with what is in it', async (branch) => {
        const path = join(root, 'home', 'raced');
        const race = async (): Promise<void> => {
            await git(['worktree', 'add', '--quiet', '--lock', '-b', branch, path]);
            await writeFile(join(path, 'unsaved.md'), 'unsaved');
        };

        await expect(worktrees.add(repo, 'mine', { madeBy: 'verb' }, { path, beforeAdd: race })).rejects.toMatchObject({
            code: 'git-failed',
            message: expect.stringContaining('already exists')
        });
        expect(await readFile(join(path, 'unsaved.md'), 'utf8')).toBe('unsaved');
        expect(await branchList()).toEqual(['main', branch].sort());
    });

    test('commits only this branch has are counted in a repository without a default branch', async () => {
        await git(['branch', '-m', 'main', 'trunk']);
        const path = join(root, 'home', 'by-hand');
        await git(['worktree', 'add', '--quiet', '-b', 'work', path]);
        await gitIn(path, ['commit', '--quiet', '--allow-empty', '--message', 'work']);
        forgetBase();

        expect((await worktrees.list(repo, { inspect: true }))[0]?.work?.ahead).toBe(1);
        await expect(worktrees.remove(repo, path, { keepBranch: false })).rejects.toMatchObject({ code: 'worktree-has-work' });
        expect(await branchList()).toEqual(['trunk', 'work']);
    });

    test('two branches whose names make one folder name get a folder each', async () => {
        const flat = (await worktrees.add(repo, 'fix-lexer')).worktree;
        const nested = (await worktrees.add(repo, 'fix/lexer')).worktree;

        expect(nested.path).toBe(`${flat.path}-2`);
        expect((await worktrees.list(repo)).map((entry) => entry.branch).sort()).toEqual(['fix-lexer', 'fix/lexer']);
    });

    // A folder without write permission stands for the files of another user a container leaves; root deletes both.
    test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
        'a folder git could not delete stays known until it is gone, and only then the branch goes',
        async () => {
            const { path } = await lexer();
            const stuck = join(path, 'build', 'stuck');
            await mkdir(stuck, { recursive: true });
            await writeFile(join(stuck, 'out.js'), 'out');
            await chmod(stuck, 0o500);

            try {
                for (const force of [false, false, true]) {
                    await expect(worktrees.remove(repo, path, { force })).rejects.toMatchObject({
                        code: 'worktree-refused',
                        message: expect.stringContaining(path)
                    });
                    expect((await worktrees.list(repo)).map((entry) => entry.path)).toEqual([path]);
                    expect(await branchList()).toEqual(['lexer', 'main']);
                }
            } finally {
                await chmod(stuck, 0o700);
            }

            await rm(path, { recursive: true });
            expect(await worktrees.remove(repo, path)).toMatchObject({ branchDeleted: true });
            expect(await worktrees.list(repo)).toEqual([]);
        }
    );

    test('a folder git no longer knows is never deleted, also when only its commits were counted', async () => {
        const { path } = await lexer();
        await gitIn(path, ['commit', '--quiet', '--allow-empty', '--message', 'work']);
        await writeFile(join(path, 'draft.md'), 'never committed');
        await rm(join(path, '.git'));
        await git(['worktree', 'prune']);

        for (const force of [false, true]) {
            await expect(worktrees.remove(repo, path, { force })).rejects.toMatchObject({
                code: 'worktree-refused',
                message: expect.stringContaining(path)
            });
        }

        expect(await readFile(join(path, 'draft.md'), 'utf8')).toBe('never committed');
        expect(await branchList()).toEqual(['lexer', 'main']);

        await rm(path, { recursive: true });
        expect(await worktrees.remove(repo, path, { force: true })).toMatchObject({ branchDeleted: true });
    });

    test('a branch that differs from another only in capitals gets no worktree', async () => {
        await worktrees.add(repo, 'Fix');

        await expect(worktrees.add(repo, 'fix')).rejects.toMatchObject({ code: 'branch-exists', message: expect.stringContaining('Fix') });
        expect((await worktrees.list(repo)).map((entry) => entry.branch)).toEqual(['Fix']);
        expect((await worktrees.add(repo, 'Fix')).created).toBe(false);
    });

    test('a new worktree is checked out by several workers, unless the person set their own number', async () => {
        const seen = join(root, 'workers');
        await onCheckout(`git config checkout.workers > "${seen}"`);

        await worktrees.add(repo, 'several');
        expect((await readFile(seen, 'utf8')).trim()).toBe(String(Math.min(6, availableParallelism())));

        await git(['config', 'checkout.workers', '3']);
        await worktrees.add(repo, 'own');
        expect((await readFile(seen, 'utf8')).trim()).toBe('3');
    });

    test('two removals of the same worktree run one after the other, and whichever comes second finds it gone', async () => {
        const worktree = await lexer();
        const results = await Promise.allSettled([worktrees.remove(repo, worktree.path), worktrees.remove(repo, worktree.path)]);
        // Each call reads the repository before it queues, so which of the two queues first is not fixed; that one removes it.
        expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
        expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: { code: 'worktree-not-found' } });
    });
});
