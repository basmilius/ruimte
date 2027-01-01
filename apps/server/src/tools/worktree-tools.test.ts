import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { WorktreeMergePayload, WorktreeSet } from '@ruimte/contracts';
import { extensionActionCall } from '../actions/context.ts';
import { serverActions } from '../actions/server-actions-test-helpers.ts';
import type { AgentHost } from '../agent-calls/host.ts';
import type { AgentMerge, RepoWorktree } from '../git/worktree-host.ts';
import { agentHostFixture, type CanvasFixture } from './agent-host-fixture-test-helpers.ts';

let fx: CanvasFixture;
let merges: AgentMerge[];
let diffed: string[];
/* The worktree set the members of a test belong to, and the conflicts a merge of each would meet, by path. */
let set: WorktreeSet | null;
let conflicts: Record<string, string[]>;

/* A host whose worktrees are these, merging and diffing nothing but noting what it was asked. */
function hostWith(worktrees: RepoWorktree[]): AgentHost {
    return {
        ...fx.host(),
        worktrees: {
            list: async () => ({ worktrees, truncated: false }),
            diff: async (path) => {
                diffed.push(path);
                return { files: [{ path: 'a.md', added: 1, deleted: 0, diff: '+a', binary: false }] } as never;
            },
            predict: async (payload) => conflicts[payload.path] ?? [],
            setOf: async () => set,
            hooks: async (payload) => ({ hooks: [], digest: 'none', branch: 'lexer', into: 'main', target: payload.repo }),
            merge: async (payload: Omit<WorktreeMergePayload, 'actionId'>) => {
                merges.push(payload);
                return { actionId: 'merge-1', summary: 'Merged.', output: '', into: 'main' };
            },
            propose: () => Promise.reject(new Error('no cards here'))
        }
    };
}

function worktreeOf(repo: string, branch: string, nodeId?: string): RepoWorktree {
    const main = join(fx.folder, repo);

    return { path: join(fx.worktree, repo, branch), branch, repo, checkout: main, main, ...(nodeId === undefined ? {} : { nodeId }) };
}

beforeEach(async () => {
    fx = await agentHostFixture();
    merges = [];
    diffed = [];
    set = null;
    conflicts = {};
});

afterEach(async () => {
    await fx.dispose();
});

describe('worktrees as an extension reads them', () => {
    test('are those of the project folder, and never of a repository a person added from outside it', async () => {
        const host = hostWith([worktreeOf('api', 'lexer'), { ...worktreeOf('elsewhere', 'parser'), outside: true }]);
        const call = extensionActionCall(host, { projectId: fx.projectId, folder: fx.folder, standing: 'outside', canvasId: null }, 'acme.board');

        expect(await serverActions.execute('worktree.list', {}, call)).toMatchObject({ status: 'completed', output: { worktrees: [{ branch: 'lexer' }] } });
        expect(await serverActions.execute('worktree.diff', { branch: 'parser', repo: null }, call)).toMatchObject({ status: 'failed' });
        expect(diffed).toEqual([]);
        expect(await serverActions.execute('worktree.diff', { branch: 'lexer', repo: null }, call)).toMatchObject({ status: 'completed' });
        expect(diffed).toEqual([join(fx.worktree, 'api', 'lexer')]);
    });

    test('name their repository by its folder in the project, which finds the worktree of a branch two of them have', async () => {
        const root: RepoWorktree = { ...worktreeOf('.', 'both'), repo: 'api', main: fx.folder, checkout: fx.folder };
        // The label of the first is the name of its folder, which may well be the path of the second.
        const nested = worktreeOf('api', 'both');
        const call = extensionActionCall(hostWith([root, nested]), { projectId: fx.projectId, folder: fx.folder, standing: 'outside', canvasId: null }, 'acme');
        const diff = (repo: string) => serverActions.execute('worktree.diff', { branch: 'both', repo }, call);

        await mkdir(join(fx.folder, 'api'));
        fx.knobs.checkouts = [
            { root: join(fx.folder, 'api'), main: join(fx.folder, 'api') },
            { root: fx.folder, main: fx.folder }
        ];

        expect(await serverActions.execute('worktree.list', {}, call)).toMatchObject({ output: { worktrees: [{ repo: '.' }, { repo: 'api' }] } });
        expect(await diff('.')).toMatchObject({ status: 'completed' });
        expect(await diff('api')).toMatchObject({ status: 'completed' });
        // Any folder in a repository names it, as in every call of git.
        expect(await diff('api/src')).toMatchObject({ status: 'completed' });
        expect(diffed).toEqual([root.path, nested.path, nested.path]);
        expect(await diff('../other')).toMatchObject({ status: 'failed', error: { code: 'outside-project' } });
    });
});

describe('worktree tools over several repositories', () => {
    test('the list names the repository of each row only when there are several', async () => {
        const two = await fx.invoke('worktree_list', {}, 'term', hostWith([worktreeOf('api', 'lexer'), worktreeOf('web', 'parser')]));
        const one = await fx.invoke('worktree_list', {}, 'term', hostWith([worktreeOf('api', 'lexer')]));

        expect(two.lines).toEqual([
            `lexer\t${join(fx.worktree, 'api', 'lexer')}\t-\t-\t0\t0\t0\tapi`,
            `parser\t${join(fx.worktree, 'web', 'parser')}\t-\t-\t0\t0\t0\tweb`
        ]);
        expect(one.lines).toEqual([`lexer\t${join(fx.worktree, 'api', 'lexer')}\t-\t-\t0\t0\t0`]);
    });

    test('a diff finds its branch in whichever repository has it, and repo picks one where two have it', async () => {
        const host = hostWith([worktreeOf('api', 'lexer'), worktreeOf('web', 'lexer'), worktreeOf('web', 'parser')]);

        await fx.invoke('worktree_diff', { branch: 'parser' }, 'term', host);
        const ambiguous = await fx.invoke('worktree_diff', { branch: 'lexer' }, 'term', host);
        await fx.invoke('worktree_diff', { branch: 'lexer', repo: 'api' }, 'term', host);

        expect(ambiguous.lines).toEqual([expect.stringMatching(/^refused\tambiguous-worktree\t/), 'repo\tapi', 'repo\tweb']);
        expect(diffed).toEqual([join(fx.worktree, 'web', 'parser'), join(fx.worktree, 'api', 'lexer')]);
    });

    test('a merge found without repo runs in the main checkout of its own repository', async () => {
        fx.knobs.modes = { 'term-1': 'full-access' };
        await fx.lineage.put({ projectId: fx.projectId, nodeId: 'chat-kid', openedBy: 'term-1', depth: 1, agent: true });

        const { lines } = await fx.invoke(
            'worktree_merge',
            { branch: 'lexer' },
            'term',
            hostWith([worktreeOf('api', 'parser'), worktreeOf('web', 'lexer', 'chat-kid')])
        );

        expect(lines[0]).toStartWith('merged\tlexer\t');
        expect(merges.map((merge) => [merge.repo, merge.path])).toEqual([[join(fx.folder, 'web'), join(fx.worktree, 'web', 'lexer')]]);
    });

    test('the list and the answer of a merge say how the tests in the worktree went', async () => {
        const result = { launchId: 'tests', name: 'Unit tests', endedAt: 0, commit: '4f2c9a1d00', changed: false } as const;
        const row = async (tests: RepoWorktree['tests']): Promise<string | undefined> => {
            const worktree = { ...worktreeOf('api', 'lexer'), size: { files: 7, added: 212, deleted: 48 }, tests };

            return (await fx.invoke('worktree_list', {}, 'term', hostWith([worktree]))).lines[0]?.split('\t').slice(-2).join('\t');
        };

        expect(await row({})).toBe('+212 -48 in 7 files\tnot tested');
        expect(await row({ result: { ...result, exitCode: 0 } })).toEndWith('\tUnit tests passed on 4f2c9a1, ended 1970-01-01T00:00:00.000Z');
        expect(await row({ result: { ...result, exitCode: 1, changed: true, commitsSince: 2 } })).toMatch(
            /failed with exit code 1 on 4f2c9a1, .*, 2 commits since$/
        );
        expect(
            await row({ result: { ...result, exitCode: 0, changed: true }, pending: { state: 'running', launchId: 'tests', name: 'Unit tests' } })
        ).toEndWith(', files changed since, running Unit tests now');
        expect(await row({ pending: { state: 'approval', launchId: 'tests', name: 'Unit tests' } })).toEndWith(
            '\tnot tested, Unit tests needs the approval of a person'
        );

        await fx.lineage.put({ projectId: fx.projectId, nodeId: 'chat-kid', openedBy: 'term-1', depth: 1, agent: true });
        const merged = await fx.invoke(
            'worktree_merge',
            { branch: 'lexer' },
            'term',
            hostWith([{ ...worktreeOf('api', 'lexer', 'chat-kid'), tests: { result: { ...result, exitCode: 1 } } }])
        );
        expect(merged.lines).toContainEqual(expect.stringMatching(/^tests\tUnit tests failed with exit code 1 on 4f2c9a1/));
    });

    describe('a worktree set', () => {
        let members: RepoWorktree[];

        beforeEach(async () => {
            fx.knobs.modes = { 'term-1': 'full-access' };
            await fx.lineage.put({ projectId: fx.projectId, nodeId: 'chat-kid', openedBy: 'term-1', depth: 1, agent: true });
            members = [worktreeOf('api', 'both', 'chat-kid'), worktreeOf('web', 'both', 'chat-kid')];
            set = {
                path: join(fx.worktree, 'both'),
                branch: 'both',
                members: members.map((member) => ({ main: member.main, label: member.repo, path: member.path })),
                skipped: []
            };
        });

        test('is diffed whole, each file under its repository', async () => {
            const { lines } = await fx.invoke('worktree_diff', { branch: 'both', stat: true }, 'term', hostWith(members));

            expect(lines).toEqual(['file\tapi/a.md\t1\t0', 'file\tweb/a.md\t1\t0']);
        });

        test('is merged member by member once every member passed its check', async () => {
            const { lines } = await fx.invoke('worktree_merge', { branch: 'both' }, 'term', hostWith(members));

            expect(lines[0]).toStartWith('merged\tboth\tmain\t');
            expect(merges.map((merge) => merge.path)).toEqual(members.map((member) => member.path));
        });

        test('a conflict one member would meet merges nothing and names the repository and the files', async () => {
            conflicts[members[1]!.path] = ['web.md'];

            const { lines } = await fx.invoke('worktree_merge', { branch: 'both' }, 'term', hostWith(members));

            expect(lines).toEqual([expect.stringMatching(/^refused\tmerge-conflict\t/), 'conflict\tweb\tweb.md']);
            expect(merges).toEqual([]);
        });
    });
});
