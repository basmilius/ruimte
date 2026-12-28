import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileExists } from '@adecore/utils/fs';
import type { WorktreeMergePayload } from '@ruimte/contracts';
import { documentPathInFolder } from '../projects/project-files.ts';
import { usageCounterAt } from '../stats/usage-counter-test-helpers.ts';
import type { UsageCounter } from '../stats/usage-counter.ts';
import { installUsageCounter } from '../stats/usage-stats.ts';
import * as conflicts from './conflict.ts';
import { GitError } from './run.ts';
import { forgetBase } from './status.ts';
import { gitIn, initRepo, repoSnapshots, type RepoSnapshots, NO_WORKTREE_AGENTS } from './test-repo.ts';
import { WorktreeMerge, type WorktreeAgent, type WorktreeAgents } from './worktree-merge.ts';
import { Worktrees } from './worktrees.ts';

let snapshots: RepoSnapshots;
let lexerPath: string;
let repo: string;
let worktrees: Worktrees;
let agents: FakeAgents;
let merges: WorktreeMerge;
let actions = 0;

class FakeAgents implements WorktreeAgents {
    rows: WorktreeAgent[] = [];
    asked = 0;
    stopped: string[] = [];
    onStop: (nodeId: string) => Promise<void> = async () => undefined;

    in(): WorktreeAgent[] {
        this.asked += 1;
        return this.rows;
    }

    async stop(nodeId: string): Promise<void> {
        await this.onStop(nodeId);
        this.stopped.push(nodeId);
        this.rows = this.rows.map((row) => (row.nodeId === nodeId ? { ...row, working: false, live: false } : row));
    }
}

function payload(path: string, extra: Partial<WorktreeMergePayload>): WorktreeMergePayload {
    return {
        repo,
        path,
        actionId: `merge-${++actions}`,
        strategy: 'merge',
        ...extra
    };
}

function run(path: string, extra: Partial<WorktreeMergePayload> = {}) {
    return merges.merge(payload(path, extra), () => undefined);
}

async function count(range: string, ...flags: string[]): Promise<number> {
    return Number.parseInt((await gitIn(repo, ['rev-list', '--count', ...flags, range])).trim(), 10);
}

/* A worktree off main with a commit of its own, made now, on whatever the test did to the repository. */
async function madeLexer(file: string, body: string): Promise<string> {
    const { worktree } = await worktrees.add(repo, 'lexer', { madeBy: 'verb', nodeId: 'chat-lexer' });
    await writeFile(join(worktree.path, file), body);
    await gitIn(worktree.path, ['add', '.']);
    await gitIn(worktree.path, ['commit', '--quiet', '--message', 'lexer']);
    return worktree.path;
}

/* The same worktree with lexer.txt, as made once for the file; so only at the start of a test. */
async function lexer(): Promise<string> {
    await snapshots.restore('lexer');
    return lexerPath;
}

beforeAll(async () => {
    snapshots = await repoSnapshots('ruimte-merge');
    repo = join(snapshots.root, 'repo');
    // The daemon commits with whatever identity the repository has; the fixture's own is enough.
    await initRepo(repo, { 'README.md': 'hi\n', 'shared.txt': 'one\n' });
    await snapshots.take('main');
    worktrees = new Worktrees(join(snapshots.root, 'home'), NO_WORKTREE_AGENTS, () => 1);
    lexerPath = await madeLexer('lexer.txt', 'lexer\n');
    await snapshots.take('lexer');
});

afterAll(async () => {
    await snapshots.dispose();
});

beforeEach(async () => {
    forgetBase();
    await snapshots.restore('main');
    worktrees = new Worktrees(join(snapshots.root, 'home'), NO_WORKTREE_AGENTS, () => 1);
    agents = new FakeAgents();
    merges = new WorktreeMerge(worktrees, agents);
});

describe('WorktreeMerge', () => {
    test('merge commits the uncommitted work first, lands a merge commit on main and removes the worktree', async () => {
        const path = await lexer();
        await writeFile(join(path, 'notes.txt'), 'new\n');
        const before = (await gitIn(repo, ['rev-parse', 'main'])).trim();

        const result = await run(path, { commitFirst: true, subject: 'Lexer: work of the agent', remove: true });

        expect(result).toMatchObject({ into: 'main', cwd: repo, removed: true, branchDeleted: true });
        expect(result.conflicts).toBeUndefined();
        expect(await readFile(join(repo, 'notes.txt'), 'utf8')).toBe('new\n');
        expect(await count(`${before}..main`, '--merges')).toBe(1);
        expect(await gitIn(repo, ['log', '--format=%s', 'main'])).toContain('Lexer: work of the agent');
        expect(await fileExists(path)).toBe(false);
        expect(await worktrees.list(repo)).toEqual([]);
    });

    test('a tag named like the branch does not take its place in a merge', async () => {
        const path = await lexer();
        await gitIn(repo, ['tag', 'lexer', 'main']);
        const before = (await gitIn(repo, ['rev-parse', 'main'])).trim();

        await run(path);

        expect(await readFile(join(repo, 'lexer.txt'), 'utf8')).toBe('lexer\n');
        expect(await count(`${before}..main`, '--merges')).toBe(1);
        expect((await gitIn(repo, ['log', '-1', '--format=%s', 'main'])).trim()).toBe("Merge branch 'lexer'");
    });

    test('squash lands exactly one commit on main and deletes the branch whose commits main does not have', async () => {
        const path = await lexer();
        await writeFile(join(path, 'more.txt'), 'more\n');
        await gitIn(path, ['add', '.']);
        await gitIn(path, ['commit', '--quiet', '--message', 'more']);
        const before = (await gitIn(repo, ['rev-parse', 'main'])).trim();

        const result = await run(path, { strategy: 'squash', subject: 'Lexer', remove: true });

        expect(result).toMatchObject({ removed: true, branchDeleted: true });
        expect(await count(`${before}..main`)).toBe(1);
        expect((await gitIn(repo, ['log', '-1', '--format=%s'])).trim()).toBe('Lexer');
        expect(await fileExists(join(repo, 'more.txt'))).toBe(true);
        expect((await gitIn(repo, ['branch', '--list', 'lexer'])).trim()).toBe('');
    });

    test('a squash whose content main already has commits nothing and still removes the worktree', async () => {
        const path = await lexer();
        await gitIn(repo, ['cherry-pick', '--quiet', 'lexer']);
        const before = (await gitIn(repo, ['rev-parse', 'main'])).trim();

        const result = await run(path, { strategy: 'squash', subject: 'Lexer', remove: true });

        expect(result).toMatchObject({ summary: 'main already has everything in lexer.', removed: true, branchDeleted: true });
        expect((await gitIn(repo, ['rev-parse', 'main'])).trim()).toBe(before);
    });

    test.each(['merge', 'rebase', 'squash'] as const)('a %s into another branch than the worktree was made from removes it', async (strategy) => {
        const path = await lexer();
        await gitIn(repo, ['checkout', '--quiet', '-b', 'release']);

        const result = await run(path, { strategy, into: 'release', subject: 'Lexer', remove: true });

        expect(result).toMatchObject({ into: 'release', removed: true, branchDeleted: true });
        expect(await fileExists(path)).toBe(false);
        expect(await readFile(join(repo, 'lexer.txt'), 'utf8')).toBe('lexer\n');
    });

    test.each(['merge', 'squash'] as const)(
        'a %s of the branch a worktree switched to keeps it while the branch it was made on holds commits of its own',
        async (strategy) => {
            const path = await lexer();
            await gitIn(path, ['checkout', '--quiet', '-b', 'side', 'main']);
            await writeFile(join(path, 'side.txt'), 'side\n');
            await gitIn(path, ['add', '.']);
            await gitIn(path, ['commit', '--quiet', '--message', 'side']);

            const result = await run(path, { strategy, remove: true });

            expect(result).toMatchObject({ into: 'main', removed: false, kept: expect.stringContaining('that main lacks') });
            expect(await fileExists(path)).toBe(true);
        }
    );

    test('without remove the worktree stays, and uncommitted work without commitFirst is refused', async () => {
        const path = await lexer();
        await writeFile(join(path, 'loose.txt'), 'x\n');
        await expect(run(path)).rejects.toMatchObject({ code: 'worktree-has-work' });

        const result = await run(path, { commitFirst: true });
        expect(result.removed).toBeUndefined();
        expect(await fileExists(path)).toBe(true);
    });

    test('rebase on a main that moved on leaves a linear history', async () => {
        const path = await lexer();
        await writeFile(join(repo, 'later.txt'), 'later\n');
        await gitIn(repo, ['add', '.']);
        await gitIn(repo, ['commit', '--quiet', '--message', 'later on main']);

        await run(path, { strategy: 'rebase' });

        expect(await count('main', '--merges')).toBe(0);
        expect(await fileExists(join(repo, 'lexer.txt'))).toBe(true);
        expect((await gitIn(repo, ['log', '--format=%s', 'main'])).split('\n').slice(0, 3)).toEqual(['lexer', 'later on main', 'init']);
    });

    test('a check that git cannot make is no promise of a merge without a conflict', async () => {
        const path = await madeLexer('shared.txt', 'from lexer\n');
        const check = (): Promise<string[]> => merges.predict({ repo, path });

        expect(await check()).toEqual([]);

        await writeFile(join(repo, 'shared.txt'), 'from main\n');
        await gitIn(repo, ['commit', '--quiet', '--all', '--message', 'main edit']);
        expect(await check()).toEqual(['shared.txt']);

        const alone = (await gitIn(path, ['commit-tree', 'HEAD^{tree}', '-m', 'alone'])).trim();
        await gitIn(path, ['reset', '--quiet', '--hard', alone]);
        await expect(check()).rejects.toMatchObject({ code: 'git-failed', message: expect.stringContaining('could not be checked') });
    });

    test('a conflict in a merge stays in the target with its files, and abort makes the checkout clean again', async () => {
        const path = await madeLexer('shared.txt', 'from lexer\n');
        await writeFile(join(repo, 'shared.txt'), 'from main\n');
        await gitIn(repo, ['commit', '--quiet', '--all', '--message', 'main edit']);

        const result = await run(path, { remove: true });

        expect(result.conflicts).toEqual(['shared.txt']);
        expect(result.removed).toBeUndefined();
        expect(await fileExists(join(repo, '.git', 'MERGE_HEAD'))).toBe(true);
        expect(await fileExists(path)).toBe(true);

        await conflicts.abortOperation(repo);
        expect(await fileExists(join(repo, '.git', 'MERGE_HEAD'))).toBe(false);
        expect((await gitIn(repo, ['status', '--porcelain'])).trim()).toBe('');
    });

    test('an agent hears that a merge it could not take back still waits in the target', async () => {
        const path = await madeLexer('shared.txt', 'from lexer\n');
        await writeFile(join(repo, 'shared.txt'), 'from main\n');
        await gitIn(repo, ['commit', '--quiet', '--all', '--message', 'main edit']);
        const abort = spyOn(conflicts, 'abortOperation').mockRejectedValue(new GitError('git-failed', 'index.lock is held'));
        const warn = spyOn(console, 'warn').mockImplementation(() => undefined);

        try {
            const refused = await merges.merge(payload(path, {}), () => undefined, { abortOnConflict: true }).catch((e: unknown) => e);

            expect(refused).toMatchObject({ code: 'merge-conflict', message: expect.stringContaining('index.lock is held') });
            expect((refused as Error).message).toContain(`a merge waits in ${repo}`);
            expect((refused as Error).message).not.toContain('as it was');
        } finally {
            abort.mockRestore();
            warn.mockRestore();
        }
    });

    test('a conflict in a squash is taken back by abort, and the person’s unrelated change stays', async () => {
        const path = await madeLexer('shared.txt', 'from lexer\n');
        await writeFile(join(repo, 'shared.txt'), 'from main\n');
        await gitIn(repo, ['commit', '--quiet', '--all', '--message', 'main edit']);
        await writeFile(join(repo, 'README.md'), 'my own edit\n');

        const result = await run(path, { strategy: 'squash', subject: 'Lexer' });
        expect(result.conflicts).toEqual(['shared.txt']);

        await conflicts.abortOperation(repo);
        expect((await gitIn(repo, ['status', '--porcelain'])).trim()).toBe('M README.md');
        expect(await readFile(join(repo, 'README.md'), 'utf8')).toBe('my own edit\n');
        expect(await readFile(join(repo, 'shared.txt'), 'utf8')).toBe('from main\n');
    });

    test('a conflict in a rebase leaves the worktree as it was', async () => {
        const path = await madeLexer('shared.txt', 'from lexer\n');
        const tip = (await gitIn(path, ['rev-parse', 'HEAD'])).trim();
        await writeFile(join(repo, 'shared.txt'), 'from main\n');
        await gitIn(repo, ['commit', '--quiet', '--all', '--message', 'main edit']);

        await expect(run(path, { strategy: 'rebase' })).rejects.toMatchObject({ code: 'merge-conflict' });

        expect((await gitIn(path, ['rev-parse', 'HEAD'])).trim()).toBe(tip);
        expect((await gitIn(path, ['status', '--porcelain'])).trim()).toBe('');
        expect((await worktrees.list(repo, { inspect: true }))[0]?.work?.operation).toBeUndefined();
    });

    test('a rebase a hook refused is no conflict, and says what git said', async () => {
        const path = await lexer();
        await writeFile(join(repo, 'other.txt'), 'main\n');
        await gitIn(repo, ['add', 'other.txt']);
        await gitIn(repo, ['commit', '--quiet', '--message', 'main edit']);
        const hook = join(repo, '.git', 'hooks', 'pre-rebase');
        await mkdir(join(repo, '.git', 'hooks'), { recursive: true });
        await writeFile(hook, '#!/bin/sh\necho "rebases are off here" >&2\nexit 1\n');
        await chmod(hook, 0o755);

        try {
            await expect(run(path, { strategy: 'rebase' })).rejects.toMatchObject({
                code: 'git-failed',
                message: expect.stringContaining('rebases are off here')
            });
        } finally {
            await rm(hook, { force: true });
        }
    });

    test('a target branch checked out nowhere is refused with the branch the project folder is on', async () => {
        const path = await lexer();
        await gitIn(repo, ['checkout', '--quiet', '-b', 'feature-x']);

        await expect(run(path)).rejects.toMatchObject({ code: 'target-not-checked-out', message: expect.stringContaining('on feature-x') });

        const into = await run(path, { into: 'feature-x' });
        expect(into).toMatchObject({ into: 'feature-x', cwd: repo });
    });

    test('a changed file in the target that the merge touches is refused in git’s words and nothing moves', async () => {
        const path = await madeLexer('shared.txt', 'from lexer\n');
        await writeFile(join(repo, 'shared.txt'), 'uncommitted by the person\n');
        const head = (await gitIn(repo, ['rev-parse', 'HEAD'])).trim();

        await expect(run(path)).rejects.toMatchObject({ code: 'merge-would-overwrite', message: expect.stringContaining('would be overwritten') });

        expect((await gitIn(repo, ['rev-parse', 'HEAD'])).trim()).toBe(head);
        expect(await readFile(join(repo, 'shared.txt'), 'utf8')).toBe('uncommitted by the person\n');
    });

    test('an agent merges into a target whose only change is the project file', async () => {
        await mkdir(join(repo, '.ruimte'), { recursive: true });
        await writeFile(documentPathInFolder(repo), '{ "version": 2, "rev": 1 }\n');
        await gitIn(repo, ['add', '.']);
        await gitIn(repo, ['commit', '--quiet', '--message', 'canvas']);

        // What a person moving a node leaves behind all day, and what a merge is never about.
        await writeFile(documentPathInFolder(repo), '{ "version": 2, "rev": 2 }\n');
        await merges.merge(payload(await madeLexer('lexer.txt', 'lexer\n'), {}), () => undefined, { cleanTarget: true });
        expect(await readFile(join(repo, 'lexer.txt'), 'utf8')).toBe('lexer\n');
    });

    test('the hooks of a merge are the runnable files of the hooks folder git uses and the configured hooks that are on', async () => {
        const path = await lexer();
        const folder = join(snapshots.root, 'team-hooks');
        await mkdir(folder, { recursive: true });
        await writeFile(join(folder, 'post-merge'), '#!/bin/sh\nexit 0\n');
        await chmod(join(folder, 'post-merge'), 0o755);
        // Not runnable, so git skips it with a hint, and so does the card; Git for Windows has no such bit to read.
        if (process.platform !== 'win32') {
            await writeFile(join(folder, 'pre-merge-commit'), '#!/bin/sh\nexit 1\n');
            await chmod(join(folder, 'pre-merge-commit'), 0o644);
        }
        await gitIn(repo, ['config', 'core.hooksPath', folder]);
        await gitIn(repo, ['config', 'hook.notify.command', 'echo merged']);
        await gitIn(repo, ['config', '--add', 'hook.notify.event', 'post-merge']);
        await gitIn(repo, ['config', '--add', 'hook.notify.event', 'pre-push']);
        await gitIn(repo, ['config', 'hook.quiet.command', 'echo never']);
        await gitIn(repo, ['config', 'hook.quiet.event', 'post-merge']);
        await gitIn(repo, ['config', 'hook.quiet.enabled', 'false']);

        const planned = await merges.hooks({ repo, path, strategy: 'merge' }, { cleanTarget: true });

        expect(planned).toMatchObject({ branch: 'lexer', into: 'main', target: repo });
        expect(planned.hooks).toEqual([
            { name: 'notify', events: ['post-merge'], command: 'echo merged' },
            { name: 'post-merge', events: ['post-merge'], path: join(folder, 'post-merge') }
        ]);
        expect((await merges.hooks({ repo, path, strategy: 'merge' })).digest).toBe(planned.digest);

        await writeFile(join(folder, 'post-merge'), '#!/bin/sh\necho changed\n');
        await expect(merges.merge(payload(path, {}), () => undefined, { hooks: planned.digest })).rejects.toMatchObject({ code: 'hooks-changed' });
        expect(await fileExists(join(repo, 'lexer.txt'))).toBe(false);
    });

    test('an agent stops at any other change in the target', async () => {
        await writeFile(join(repo, 'note.txt'), 'one\n');
        await gitIn(repo, ['add', '.']);
        await gitIn(repo, ['commit', '--quiet', '--message', 'note']);

        await writeFile(join(repo, 'note.txt'), 'two\n');
        await expect(merges.merge(payload(await madeLexer('other.txt', 'lexer\n'), {}), () => undefined, { cleanTarget: true })).rejects.toMatchObject({
            code: 'target-dirty'
        });
    });

    test('two merges of one worktree run one after the other, and the second finds it gone', async () => {
        const path = await lexer();
        agents.rows = [{ nodeId: 'chat-lexer', working: false, live: true }];
        const reached = Promise.withResolvers<void>();
        const released = Promise.withResolvers<void>();
        agents.onStop = () => {
            reached.resolve();
            return released.promise;
        };

        const first = run(path, { stopAgent: true, remove: true });
        await reached.promise;
        const second = run(path, { remove: true }).catch((error: unknown) => error);
        // A git call of the test's own gives the second merge every chance to get past a lock that did not hold.
        await gitIn(repo, ['status', '--porcelain']);
        expect(agents.asked).toBe(1);
        released.resolve();

        expect(await first).toMatchObject({ removed: true });
        expect(await second).toMatchObject({ code: 'worktree-not-found' });
    });

    test('an agent in a turn is refused without stopAgent, and with it is stopped before its work is committed', async () => {
        const path = await lexer();
        agents.rows = [{ nodeId: 'chat-lexer', working: true, live: true }];
        await expect(run(path, { commitFirst: true })).rejects.toMatchObject({ code: 'agent-working' });
        expect(agents.stopped).toEqual([]);

        // What the agent wrote while it was being stopped still lands in the commit.
        agents.onStop = async () => {
            await writeFile(join(path, 'last-words.txt'), 'written while stopping\n');
        };
        await run(path, { commitFirst: true, stopAgent: true });

        expect(agents.stopped).toEqual(['chat-lexer']);
        expect(await readFile(join(repo, 'last-words.txt'), 'utf8')).toBe('written while stopping\n');
    });

    test('a target that switched branches while the agent was stopped is refused and neither branch moves', async () => {
        const path = await lexer();
        agents.rows = [{ nodeId: 'chat-lexer', working: true, live: true }];
        agents.onStop = async () => {
            await gitIn(repo, ['switch', '--quiet', '--create', 'elsewhere']);
        };
        const main = (await gitIn(repo, ['rev-parse', 'main'])).trim();

        await expect(run(path, { stopAgent: true })).rejects.toMatchObject({ code: 'target-not-checked-out' });

        expect((await gitIn(repo, ['rev-parse', 'main'])).trim()).toBe(main);
        expect((await gitIn(repo, ['rev-parse', 'elsewhere'])).trim()).toBe(main);
    });

    test('a second squash of the same branch leaves no prepared message behind, and the next merge is not refused', async () => {
        const path = await lexer();
        await run(path, { strategy: 'squash', subject: 'Lexer' });
        const squashed = (await gitIn(repo, ['rev-parse', 'main'])).trim();

        const again = await run(path, { strategy: 'squash', subject: 'Lexer' });

        expect(again.summary).toBe('main already has everything in lexer.');
        expect(await fileExists(join(repo, '.git', 'SQUASH_MSG'))).toBe(false);
        expect((await gitIn(repo, ['rev-parse', 'main'])).trim()).toBe(squashed);
        await expect(run(path, { strategy: 'squash', subject: 'Lexer' })).resolves.toMatchObject({ into: 'main' });
    });

    test('a prepared message with nothing staged or unmerged is not a squash that waits', async () => {
        const path = await lexer();
        await writeFile(join(repo, '.git', 'SQUASH_MSG'), 'left behind\n');
        await expect(run(path)).resolves.toMatchObject({ summary: 'Merged lexer into main.' });
    });

    test('a squash that waits with staged work is still refused', async () => {
        const path = await lexer();
        await writeFile(join(repo, '.git', 'SQUASH_MSG'), 'halfway\n');
        await writeFile(join(repo, 'README.md'), 'staged\n');
        await gitIn(repo, ['add', 'README.md']);
        await expect(run(path)).rejects.toMatchObject({ code: 'target-busy' });
    });

    describe('usage', () => {
        let clock: number;
        let counter: UsageCounter;

        function mergesCounted(): number {
            clock += 86_400_000;
            return counter.finished()[0]?.counts['worktree.merges'] ?? 0;
        }

        beforeEach(() => {
            clock = Date.parse('2026-10-14T10:00:00Z');
            counter = usageCounterAt(() => clock);
            installUsageCounter(counter);
        });

        afterEach(() => {
            installUsageCounter(null);
        });

        test('a merge that landed counts once', async () => {
            await run(await lexer());
            expect(mergesCounted()).toBe(1);
        });

        test('a merge a hook stopped waits in the target and does not count', async () => {
            const path = await lexer();
            const hook = join(repo, '.git', 'hooks', 'pre-merge-commit');
            await writeFile(hook, '#!/bin/sh\nexit 1\n');
            await chmod(hook, 0o755);

            const result = await run(path);

            expect(result.conflicts).toEqual([]);
            expect(await fileExists(join(repo, '.git', 'MERGE_HEAD'))).toBe(true);
            expect(mergesCounted()).toBe(0);
        });
    });
});
