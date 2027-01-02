import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { ActionRegistry } from '@ruimte/actions';
import { textCheck, type GitFile, type GitStatus, type ProjectCanvasView, type RequestType, type Worktree } from '@ruimte/contracts';
import { PERSON_ACTION_CALL, VOICE_ACTION_CALL } from '@/action-port/perform';
import { useDocument } from '@/state/document';
import { TransportError } from '@/transport-api/transport';
import { answeringTransport, type Answers, type AskedRequest } from '../../testing/answering-transport';
import { gitStatus } from '../../testing/project-fixtures';
import { confirmed, questionOf } from './action-support';
import { developerActions } from './developer-actions';

const FOLDER = '/work/atlas';

function status(extra: Partial<GitStatus> = {}): GitStatus {
    return gitStatus({ root: FOLDER, ...extra });
}

function file(path: string, state: GitFile['state']): GitFile {
    return { path, state, status: 'M', added: 1, deleted: 0, binary: false };
}

interface Fake {
    registry: ActionRegistry<void>;
    asked: AskedRequest[];
    of(type: RequestType): Record<string, unknown>[];
}

function worktree(branch: string, extra: Partial<Worktree> = {}): Worktree {
    return {
        path: `/home/.ruimte/worktrees/${branch}`,
        branch,
        from: { branch: 'main', commit: 'abc' },
        ...extra
    };
}

function fake(answers: Answers, options: { hidden?: string[] } = {}): Fake {
    const { transport, asked } = answeringTransport({
        'git.repos': () => ({
            repos: [
                { path: FOLDER, label: 'atlas', kind: 'root' },
                { path: `${FOLDER}/web`, label: 'web', kind: 'nested' }
            ],
            truncated: false
        }),
        'git.worktree-list': () => ({ worktrees: [] }),
        'git.status': () => status(),
        'git.action': (payload) => ({ actionId: payload.actionId, summary: `${payload.kind} done`, output: '' }),
        ...answers
    });
    let runs = 0;
    const registry = new ActionRegistry<void>(
        developerActions(useDocument, {
            transport: () => transport,
            folder: () => FOLDER,
            projectId: () => 'atlas',
            hiddenRepos: () => options.hidden ?? [],
            runId: () => `run-${++runs}`
        })
    );
    return { registry, asked, of: (type) => asked.filter((entry) => entry.type === type).map((entry) => entry.payload) };
}

const main: ProjectCanvasView = {
    kind: 'canvas',
    id: 'main',
    name: 'Main',
    nodes: [
        { id: 'lexer-agent', kind: 'chat', title: 'Lexer', x: 0, y: 0, w: 400, h: 300, cwd: '/home/.ruimte/worktrees/lexer/src' },
        { id: 'elsewhere', kind: 'terminal', title: 'Shell', x: 500, y: 0, w: 400, h: 300, cwd: FOLDER }
    ],
    texts: [],
    edges: [],
    layouts: []
};

beforeEach(() => {
    useDocument.getState().load({ version: 3, rev: 1, name: 'Atlas', color: '#000', views: [main] }, { activeViewId: 'main', views: {} });
});

afterEach(() => {
    useDocument.getState().load(null, null);
});

describe('git actions for a person', () => {
    test('stage and unstage the path the panel names without looking it up', async () => {
        const { registry, asked } = fake({ 'git.stage': () => ({}) });
        await registry.execute('git.stage', { repository: `${FOLDER}/web`, paths: ['a.ts'] }, PERSON_ACTION_CALL);
        await registry.execute('git.unstage', { repository: `${FOLDER}/web`, paths: ['a.ts'] }, PERSON_ACTION_CALL);
        expect(asked).toEqual([
            { type: 'git.stage', payload: { cwd: `${FOLDER}/web`, paths: ['a.ts'], staged: true } },
            { type: 'git.stage', payload: { cwd: `${FOLDER}/web`, paths: ['a.ts'], staged: false } }
        ]);
    });

    test('a checkout on a Windows share is a path the panel names too', async () => {
        const share = '\\\\server\\share\\repo';
        const { registry, asked } = fake({ 'git.stage': () => ({}) });
        await registry.execute('git.stage', { repository: share, paths: ['a.ts'] }, PERSON_ACTION_CALL);
        expect(asked).toEqual([{ type: 'git.stage', payload: { cwd: share, paths: ['a.ts'], staged: true } }]);
    });

    test('a person runs a discard straight away, since the dialog asked', async () => {
        const { registry, of } = fake({ 'git.discard': () => ({ stash: 'stash@{0}' }) });
        const result = await registry.execute('git.discard', { repository: FOLDER, paths: ['a.ts'] }, PERSON_ACTION_CALL);
        expect(result).toMatchObject({ status: 'completed', output: { repository: 'atlas', stash: 'stash@{0}' } });
        expect(of('git.discard')).toEqual([{ cwd: FOLDER, paths: ['a.ts'] }]);
    });

    test('a diverged pull keeps the machine code, so the panel still asks how it comes together', async () => {
        const { registry } = fake({
            'git.action': () => {
                throw new TransportError('diverged', 'main and the remote have both moved on.');
            }
        });
        const result = await registry.execute('git.pull', { repository: FOLDER, strategy: null, run: 'mine' }, PERSON_ACTION_CALL);
        expect(result).toMatchObject({ status: 'failed', error: { code: 'diverged', message: 'main and the remote have both moved on.' } });
    });

    test('commit takes where the panel weighed it should land, and reports the commit', async () => {
        const { registry, of } = fake({
            'git.action': (payload) => ({ actionId: payload.actionId, summary: 'Committed fix.', output: '', commit: { hash: 'abc', subject: 'fix' } })
        });
        const result = await registry.execute(
            'git.commit',
            { repository: `${FOLDER}/web`, message: 'fix', body: null, push: true, stageAll: true, run: 'mine' },
            PERSON_ACTION_CALL
        );
        expect(of('git.action')).toEqual([{ cwd: `${FOLDER}/web`, actionId: 'mine', kind: 'commit-push', subject: 'fix', stageAll: true }]);
        expect(of('git.status')).toEqual([]);
        expect(result).toMatchObject({ status: 'completed', output: { runs: [{ repository: 'web', commit: { hash: 'abc' }, error: null }] } });
    });

    test('a forced push overwrites the remote branch of the one repository it names, and never of the whole folder', async () => {
        const { registry, of } = fake({});
        expect(await registry.execute('git.push', { repository: null, force: true, run: 'mine' }, PERSON_ACTION_CALL)).toMatchObject({
            status: 'failed',
            error: { code: 'name-a-repository' }
        });
        expect(of('git.action')).toEqual([]);
        const result = await registry.execute('git.push', { repository: `${FOLDER}/web`, force: true, run: 'mine' }, PERSON_ACTION_CALL);
        expect(of('git.action')).toEqual([{ cwd: `${FOLDER}/web`, actionId: 'mine', kind: 'force-push' }]);
        expect(of('git.status')).toEqual([]);
        expect(result).toMatchObject({ status: 'completed', output: { runs: [{ repository: 'web', summary: 'force-push done', error: null }] } });
    });

    test('a resolution is the merged file over its digest or one side, never neither', async () => {
        const { registry, of } = fake({ 'git.resolve': () => ({ remaining: 0 }) });
        expect(
            await registry.execute('git.resolveConflict', { repository: FOLDER, path: 'a.ts', content: 'x', take: null, hash: null }, PERSON_ACTION_CALL)
        ).toMatchObject({ status: 'failed', error: { code: 'invalid-resolution' } });
        expect(
            await registry.execute('git.resolveConflict', { repository: FOLDER, path: 'a.ts', content: null, take: 'ours', hash: null }, PERSON_ACTION_CALL)
        ).toMatchObject({ status: 'completed', output: { remaining: 0 } });
        expect(of('git.resolve')).toEqual([{ cwd: FOLDER, path: 'a.ts', take: 'ours' }]);
    });

    test('worktree remove takes the one at the path, also when another goes by the same branch, and forces only when told', async () => {
        const { registry, of } = fake({
            'git.worktree-list': () => ({ worktrees: [{ ...worktree('lexer'), path: '/elsewhere/lexer' }, worktree('lexer')] }),
            'git.worktree-remove': () => ({ branchDeleted: true, branchCommit: 'def' })
        });
        const result = await registry.execute('worktree.remove', { path: '/home/.ruimte/worktrees/lexer', branch: 'lexer', force: false }, PERSON_ACTION_CALL);
        expect(of('git.worktree-remove')).toEqual([{ repo: FOLDER, path: '/home/.ruimte/worktrees/lexer' }]);
        expect(result).toMatchObject({ status: 'completed', output: { branch: 'lexer', branchDeleted: true, branchCommit: 'def' } });
    });

    test('worktree remove leaves a worktree that is on another branch than the person was asked about', async () => {
        const { registry, of } = fake({
            'git.worktree-list': () => ({ worktrees: [{ ...worktree('parser'), path: '/home/.ruimte/worktrees/lexer' }] })
        });
        const result = await registry.execute('worktree.remove', { path: '/home/.ruimte/worktrees/lexer', branch: 'lexer', force: true }, PERSON_ACTION_CALL);
        expect(result).toMatchObject({ status: 'failed', error: { code: 'worktree-changed' } });
        expect(of('git.worktree-remove')).toEqual([]);
    });
});

describe('git actions for Voice', () => {
    test('names a repository by its label and refuses one the project does not have', async () => {
        const { registry, of } = fake({ 'git.refs': () => ({ refs: [], current: 'main', stashes: [] }) });
        expect(await registry.execute('git.refs', { repository: 'web' }, VOICE_ACTION_CALL)).toMatchObject({ status: 'completed' });
        expect(of('git.refs')).toEqual([{ cwd: `${FOLDER}/web` }]);
        const unknown = await registry.execute('git.refs', { repository: 'api' }, VOICE_ACTION_CALL);
        expect(unknown).toMatchObject({ status: 'failed', error: { code: 'unknown-repository' } });
        expect(unknown.status === 'failed' && unknown.error.message).toContain('“atlas” and “web”');
    });

    test.each([
        ['not-a-repo', 'unknown-repository'],
        ['timeout', 'timeout']
    ])('a worktree list that fails with %s names a repository all the same, and an unknown name is refused with %s', async (listed, refused) => {
        const { registry } = fake({
            'git.refs': () => ({ refs: [], current: 'main', stashes: [] }),
            'git.worktree-list': () => {
                throw new TransportError(listed, 'No worktrees');
            }
        });
        expect(await registry.execute('git.refs', { repository: 'web' }, VOICE_ACTION_CALL)).toMatchObject({ status: 'completed' });
        expect(await registry.execute('git.refs', { repository: 'lexer' }, VOICE_ACTION_CALL)).toMatchObject({ error: { code: refused } });
    });

    test('status over every repository leaves out the ones a person hid', async () => {
        const { registry, of } = fake({}, { hidden: ['web'] });
        const result = await registry.execute('git.status', { repository: null }, VOICE_ACTION_CALL);
        expect(result).toMatchObject({ status: 'completed', output: { repositories: [{ repository: 'atlas', kind: 'root', error: null }] } });
        expect(of('git.status')).toEqual([{ cwd: FOLDER }]);
    });

    test('discard asks first, naming the files and the repository, and changes nothing before the answer', async () => {
        const { registry, of } = fake({ 'git.discard': () => ({ stash: null }) });
        const asked = await registry.execute('git.discard', { repository: 'web', paths: ['a.ts', 'b.ts'] }, VOICE_ACTION_CALL);
        expect(questionOf(asked)).toContain('2 files in web');
        expect(questionOf(asked)).toContain('a.ts and b.ts');
        expect(of('git.discard')).toEqual([]);
        expect(await confirmed(registry, asked)).toMatchObject({ status: 'completed', output: { stash: null } });
        expect(of('git.discard')).toEqual([{ cwd: `${FOLDER}/web`, paths: ['a.ts', 'b.ts'] }]);
    });

    test('a push over the folder asks for the repositories with commits for their upstream, and one failure does not stop the rest', async () => {
        const { registry, of } = fake({
            'git.status': ({ cwd }) => (cwd === FOLDER ? status({ ahead: 2 }) : status({ branch: 'dev', upstream: 'origin/dev', ahead: 1 })),
            'git.action': (payload) => {
                if (payload.cwd === FOLDER) {
                    throw new TransportError('git-failed', 'rejected');
                }
                return { actionId: payload.actionId, summary: 'Pushed dev.', output: '' };
            }
        });
        const asked = await registry.execute('git.push', { repository: null, run: null }, VOICE_ACTION_CALL);
        expect(questionOf(asked)).toContain('atlas: 2 commits of main to origin/main');
        expect(questionOf(asked)).toContain('web: 1 commit of dev to origin/dev');
        expect(of('git.action')).toEqual([]);
        const result = await confirmed(registry, asked);
        expect(result).toMatchObject({
            status: 'completed',
            output: {
                runs: [
                    { repository: 'atlas', error: { code: 'git-failed', message: 'rejected' } },
                    { repository: 'web', summary: 'Pushed dev.', error: null }
                ]
            }
        });
    });

    test('a push of a renamed branch asks about the name it goes out under, not the old upstream', async () => {
        const { registry } = fake({ 'git.status': () => status({ branch: 'new', upstream: 'origin/old', ahead: 1 }) });
        const asked = await registry.execute('git.push', { repository: 'atlas', run: null }, VOICE_ACTION_CALL);

        expect(questionOf(asked)).toContain('atlas: 1 commit of new to the remote.');
    });

    test('nothing to push anywhere is refused before anything is asked', async () => {
        const { registry } = fake({});
        expect(await registry.execute('git.push', { repository: null, run: null }, VOICE_ACTION_CALL)).toMatchObject({
            status: 'failed',
            error: { code: 'nothing-to-push' }
        });
    });

    test('a pull never says how a diverged branch comes together for Voice', async () => {
        const { registry, of } = fake({});
        expect(await registry.execute('git.pull', { repository: 'atlas', strategy: 'merge' }, VOICE_ACTION_CALL)).toMatchObject({
            status: 'failed',
            error: { code: 'forbidden-field' }
        });
        const asked = await registry.execute('git.pull', { repository: 'atlas', strategy: null }, VOICE_ACTION_CALL);
        expect(questionOf(asked)).toContain('Only a fast-forward');
        expect(of('git.action')).toEqual([]);
        expect(await confirmed(registry, asked)).toMatchObject({ status: 'completed' });
        expect(of('git.action')).toEqual([{ cwd: FOLDER, actionId: 'run-2', kind: 'pull' }]);
    });

    test.each([
        ['git.sync', { repository: 'atlas', strategy: null }, { kind: 'sync' }],
        ['git.publishBranch', { repository: 'atlas' }, { kind: 'publish' }],
        ['git.deleteBranch', { repository: 'atlas', branch: 'old' }, { kind: 'delete-branch', ref: 'old' }],
        ['git.popStash', { repository: 'atlas', stash: 'stash@{0}' }, { kind: 'stash-pop', ref: 'stash@{0}' }]
    ] as const)('%s sends its git command only after approval', async (name, input, command) => {
        const { registry, of } = fake({ 'git.refs': () => ({ refs: [], current: 'main', stashes: [{ ref: 'stash@{0}', message: 'Saved edits' }] }) });
        const asked = await registry.execute(name, input, VOICE_ACTION_CALL);
        expect(asked.status).toBe('needs_confirmation');
        expect(of('git.action')).toEqual([]);
        expect(await confirmed(registry, asked)).toMatchObject({ status: 'completed' });
        expect(of('git.action')).toEqual([{ cwd: FOLDER, actionId: 'run-2', ...command }]);
    });

    test('a commit with nothing staged over two changed repositories waits for staging', async () => {
        const { registry } = fake({ 'git.status': () => status({ files: [file('a.ts', 'unstaged')] }) });
        expect(await registry.execute('git.commit', { repository: null, message: 'fix', body: null, push: null }, VOICE_ACTION_CALL)).toMatchObject({
            status: 'failed',
            error: { code: 'nothing-to-commit' }
        });
    });

    test('a commit asks with the staged files and the message, then commits only where something is staged', async () => {
        const { registry, of } = fake({
            'git.status': ({ cwd }) =>
                status(cwd === FOLDER ? { files: [file('a.ts', 'staged'), file('b.ts', 'unstaged')] } : { files: [file('c.ts', 'unstaged')] })
        });
        const asked = await registry.execute('git.commit', { repository: null, message: 'fix', body: null, push: null }, VOICE_ACTION_CALL);
        expect(questionOf(asked)).toContain('Commit “fix” in “atlas”?');
        expect(questionOf(asked)).toContain('atlas on main: a.ts.');
        expect(of('git.action')).toEqual([]);
        await confirmed(registry, asked);
        expect(of('git.action')).toEqual([{ cwd: FOLDER, actionId: 'run-2', kind: 'commit', subject: 'fix', stageAll: false }]);
    });

    test('checkout of a clean tree switches at once; a changed tree asks and stashes first', async () => {
        const clean = fake({});
        expect(await clean.registry.execute('git.checkout', { repository: 'atlas', branch: 'dev' }, VOICE_ACTION_CALL)).toMatchObject({ status: 'completed' });
        expect(clean.of('git.action')).toEqual([{ cwd: FOLDER, actionId: 'run-1', kind: 'checkout', ref: 'dev' }]);

        const dirty = fake({ 'git.status': () => status({ files: [file('a.ts', 'staged'), file('a.ts', 'unstaged')] }) });
        const asked = await dirty.registry.execute('git.checkout', { repository: 'atlas', branch: 'dev' }, VOICE_ACTION_CALL);
        expect(questionOf(asked)).toContain('1 changed file on main: a.ts');
        expect(dirty.of('git.action')).toEqual([]);
        await confirmed(dirty.registry, asked);
        expect(dirty.of('git.action')).toEqual([{ cwd: FOLDER, actionId: 'run-2', kind: 'checkout', ref: 'dev', stash: true }]);
    });

    test('a merge that stops with conflicts is not a failure: the files come back', async () => {
        const { registry, of } = fake({
            'git.action': (payload) => ({ actionId: payload.actionId, summary: '1 file conflicts.', output: '', conflicts: ['a.ts'] })
        });
        const asked = await registry.execute('git.merge', { repository: 'atlas', branch: 'dev' }, VOICE_ACTION_CALL);
        expect(questionOf(asked)).toContain('Merge dev into main in atlas?');
        expect(of('git.action')).toEqual([]);
        expect(await confirmed(registry, asked)).toMatchObject({ status: 'completed', output: { conflicts: ['a.ts'] } });
        expect(of('git.action')).toEqual([{ cwd: FOLDER, actionId: 'run-2', kind: 'merge', ref: 'dev' }]);
    });

    test('only a person rebases, force pushes, accepts a resolution or removes a worktree', async () => {
        const { registry, asked } = fake({});
        for (const [name, input] of [
            ['git.rebase', { repository: 'atlas', onto: 'main' }],
            ['git.resolveConflict', { repository: 'atlas', path: 'a.ts', content: null, take: 'ours', hash: null }],
            ['git.proposeResolution', { repository: 'atlas', path: 'a.ts' }],
            ['worktree.remove', { path: '/home/.ruimte/worktrees/lexer', branch: 'lexer' }]
        ] as const) {
            expect(await registry.execute(name, input, VOICE_ACTION_CALL)).toMatchObject({ status: 'failed', error: { code: 'forbidden-action' } });
        }
        expect(await registry.execute('git.push', { repository: 'atlas', force: true }, VOICE_ACTION_CALL)).toMatchObject({
            status: 'failed',
            error: { code: 'forbidden-field' }
        });
        expect(asked).toEqual([]);
    });

    test('Voice takes a waiting merge back after asking, and never finishes one', async () => {
        const { registry, of } = fake({
            'git.conflicts': () => ({ operation: 'merge', ours: 'main', theirs: 'dev', files: [{ path: 'a.ts', kind: 'text' }] }),
            'git.operation': (payload) => ({ actionId: payload.actionId, summary: 'Took the merge back.', output: '' })
        });
        expect(await registry.execute('git.operation', { repository: 'atlas', step: 'continue' }, VOICE_ACTION_CALL)).toMatchObject({
            error: { code: 'forbidden-field' }
        });
        const asked = await registry.execute('git.operation', { repository: 'atlas', step: 'abort' }, VOICE_ACTION_CALL);
        expect(questionOf(asked)).toContain('Take back the merge in atlas?');
        expect(of('git.operation')).toEqual([]);
        await confirmed(registry, asked);
        expect(of('git.operation')).toEqual([{ cwd: FOLDER, actionId: 'run-2', action: 'abort' }]);
    });
});

describe('worktree actions for Voice', () => {
    const lexer = worktree('lexer', { nodeId: 'lexer-agent', work: { changed: 1, untracked: 1, ahead: 2 } });

    test('list names the nodes working in each worktree', async () => {
        const { registry } = fake({ 'git.worktree-list': () => ({ worktrees: [lexer] }) });
        expect(await registry.execute('worktree.list', {}, VOICE_ACTION_CALL)).toMatchObject({
            output: { worktrees: [{ branch: 'lexer', nodes: ['lexer-agent'], from: 'main', changed: 1, untracked: 1, ahead: 2 }] }
        });
    });

    test('merge asks first, commits the loose work and never removes the worktree or rebases', async () => {
        const { registry, of } = fake({
            'git.worktree-list': () => ({ worktrees: [lexer] }),
            'git.worktree-merge': (payload) => ({ actionId: payload.actionId, summary: '1 file conflicts.', output: '', cwd: FOLDER, conflicts: ['a.ts'] })
        });
        expect(await registry.execute('worktree.merge', { branch: 'lexer', strategy: 'rebase', message: null }, VOICE_ACTION_CALL)).toMatchObject({
            error: { code: 'forbidden-field' }
        });
        expect(await registry.execute('worktree.merge', { branch: 'lexer', strategy: 'squash', message: null, remove: true }, VOICE_ACTION_CALL)).toMatchObject(
            {
                error: { code: 'forbidden-field' }
            }
        );
        const asked = await registry.execute('worktree.merge', { branch: 'lexer', strategy: 'squash', message: null }, VOICE_ACTION_CALL);
        expect(questionOf(asked)).toContain('into main');
        expect(questionOf(asked)).toContain('2 uncommitted files committed first');
        expect(of('git.worktree-merge')).toEqual([]);
        expect(await confirmed(registry, asked)).toMatchObject({ output: { branch: 'lexer', conflicts: ['a.ts'], cwd: FOLDER } });
        expect(of('git.worktree-merge')).toEqual([
            {
                repo: FOLDER,
                path: '/home/.ruimte/worktrees/lexer',
                actionId: 'run-2',
                strategy: 'squash',
                subject: 'Lexer: work of the agent',
                commitFirst: true
            }
        ]);
    });

    test('create asks first and binds nothing on its own', async () => {
        const { registry, of } = fake({ 'git.worktree-add': () => ({ worktree: worktree('docs'), created: true }) });
        const asked = await registry.execute('worktree.create', { branch: 'docs' }, VOICE_ACTION_CALL);
        expect(questionOf(asked)).toContain('Create a worktree on docs?');
        expect(of('git.worktree-add')).toEqual([]);
        expect(await confirmed(registry, asked)).toMatchObject({ output: { created: true } });
        expect(of('git.worktree-add')).toEqual([{ repo: FOLDER, branch: 'docs', projectId: 'atlas' }]);
    });

    describe('cancelling a git run', () => {
        test('Voice cancels only a run it started, while it goes, and says nothing is rolled back', async () => {
            let release: () => void = () => undefined;
            let asked: () => void = () => undefined;
            const running = new Promise<void>((resolve) => {
                asked = resolve;
            });
            const { registry, of } = fake({
                'git.action': (payload) =>
                    new Promise((resolve) => {
                        release = () => resolve({ actionId: payload.actionId, summary: 'Fetched.', output: '' });
                        asked();
                    }),
                'git.cancel': () => ({})
            });
            const fetching = registry.execute('git.fetch', { repository: 'atlas' }, VOICE_ACTION_CALL);
            await running;
            expect(await registry.execute('operation.cancel', { operationId: 'git:someone-else' }, VOICE_ACTION_CALL)).toMatchObject({
                error: { code: 'not-yours' }
            });
            expect(await registry.execute('operation.cancel', { operationId: 'agent.start:chat-1' }, VOICE_ACTION_CALL)).toMatchObject({
                error: { code: 'unknown-operation' }
            });
            const cancelled = await registry.execute('operation.cancel', { operationId: null }, VOICE_ACTION_CALL);
            expect(cancelled).toMatchObject({
                status: 'completed',
                output: { operations: [{ operationId: 'git:run-1', status: 'cancelled', detail: expect.stringContaining('Nothing is rolled back') }] }
            });
            expect(of('git.cancel')).toEqual([{ actionId: 'run-1' }]);
            release();
            await fetching;
            expect(await registry.execute('operation.cancel', { operationId: null }, VOICE_ACTION_CALL)).toMatchObject({ output: { operations: [] } });
        });

        test('a cancel over several repositories stops the one that goes and starts none after it', async () => {
            let stop: () => void = () => undefined;
            let asked: () => void = () => undefined;
            const running = new Promise<void>((resolve) => {
                asked = resolve;
            });
            const { registry, of } = fake({
                'git.status': () => status({ ahead: 1 }),
                'git.action': () =>
                    new Promise((_resolve, reject) => {
                        stop = () => reject(new TransportError('git-failed', 'The action was canceled.'));
                        asked();
                    }),
                'git.cancel': () => {
                    stop();
                    return {};
                }
            });
            const pushing = confirmed(registry, await registry.execute('git.push', { repository: null, run: null }, VOICE_ACTION_CALL));
            await running;
            await registry.execute('operation.cancel', { operationId: null }, VOICE_ACTION_CALL);
            expect(await pushing).toMatchObject({
                status: 'completed',
                output: {
                    runs: [
                        { repository: 'atlas', error: { code: 'git-failed' } },
                        { repository: 'web', error: { code: 'canceled' } }
                    ]
                }
            });
            expect(of('git.action').map((payload) => payload.cwd)).toEqual([FOLDER]);
        });

        test('a cancel while the repositories are still read starts no git at all', async () => {
            let read: () => void = () => undefined;
            let asked: () => void = () => undefined;
            const reading = new Promise<void>((resolve) => {
                asked = resolve;
            });
            const { registry, of } = fake({
                'git.repos': () =>
                    new Promise((resolve) => {
                        read = () => resolve({ repos: [{ path: FOLDER, label: 'atlas', kind: 'root' }], truncated: false });
                        asked();
                    }),
                'git.cancel': () => ({})
            });
            const fetching = registry.execute('git.fetch', { repository: 'atlas' }, VOICE_ACTION_CALL);
            await reading;
            await registry.execute('operation.cancel', { operationId: null }, VOICE_ACTION_CALL);
            read();
            expect(await fetching).toMatchObject({ status: 'failed', error: { code: 'canceled' } });
            expect(of('git.action')).toEqual([]);
        });

        test('taking a rebase back is said to go on, since the machine has nothing to stop it with', async () => {
            let release: () => void = () => undefined;
            let asked: () => void = () => undefined;
            const running = new Promise<void>((resolve) => {
                asked = resolve;
            });
            const { registry, of } = fake({
                'git.operation': (payload) =>
                    new Promise((resolve) => {
                        release = () => resolve({ actionId: payload.actionId, summary: 'Took the rebase back.', output: '' });
                        asked();
                    })
            });
            const aborting = registry.execute('git.operation', { repository: FOLDER, step: 'abort', run: 'panel-8' }, PERSON_ACTION_CALL);
            await running;
            expect(await registry.execute('operation.cancel', { operationId: 'git:panel-8' }, PERSON_ACTION_CALL)).toMatchObject({
                output: { operations: [{ operationId: 'git:panel-8', status: 'left' }] }
            });
            expect(of('git.cancel')).toEqual([]);
            release();
            expect(await aborting).toMatchObject({ status: 'completed' });
        });

        test('a person cancels the run of the panel by the id its progress streams under', async () => {
            const { registry, of } = fake({ 'git.cancel': () => ({}) });
            expect(await registry.execute('operation.cancel', { operationId: 'git:panel-7' }, PERSON_ACTION_CALL)).toMatchObject({
                output: { operations: [{ operationId: 'git:panel-7', status: 'over' }] }
            });
            expect(of('git.cancel')).toEqual([{ actionId: 'panel-7' }]);
        });
    });
});

describe('branch comparison actions', () => {
    const FROM = 'a'.repeat(40);
    const TO = 'b'.repeat(40);

    test('a person and Voice read a comparison from the repository they name, in merge-base mode unless told otherwise', async () => {
        const { registry, of } = fake({
            'git.compare': () => ({
                from: 'main',
                to: 'topic',
                fromCommit: FROM,
                toCommit: TO,
                baseCommit: FROM,
                mode: 'merge-base',
                diff: { path: '', diff: '', added: 0, deleted: 0, binary: false, files: [] },
                left: { commits: [], next: null },
                right: { commits: [], next: null }
            })
        });

        expect(await registry.execute('git.compare', { repository: `${FOLDER}/web`, from: 'main', to: 'topic', mode: null }, PERSON_ACTION_CALL)).toMatchObject(
            {
                status: 'completed'
            }
        );
        expect(await registry.execute('git.compare', { repository: 'web', from: 'main', to: 'topic', mode: 'tips' }, VOICE_ACTION_CALL)).toMatchObject({
            status: 'completed'
        });
        expect(of('git.compare')).toEqual([
            { cwd: `${FOLDER}/web`, from: 'main', to: 'topic', mode: 'merge-base' },
            { cwd: `${FOLDER}/web`, from: 'main', to: 'topic', mode: 'tips' }
        ]);
    });
});

describe('git.diff action', () => {
    const PATCH = 'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,2 @@\n one\n-two\n+TWO\n';

    test('asks for omitNewText on a single-file diff and reconstructs newText from newTextOmitted', async () => {
        const { registry, of } = fake({
            'git.diff': () => ({
                path: 'src/a.ts',
                diff: PATCH,
                added: 1,
                deleted: 1,
                binary: false,
                oldText: 'one\ntwo\n',
                newTextOmitted: true,
                newTextCheck: textCheck('one\nTWO\n')
            })
        });

        const outcome = await registry.execute(
            'git.diff',
            { repository: FOLDER, path: 'src/a.ts', scope: 'worktree', commit: null, staged: false, ignoreWhitespace: false, base: null },
            PERSON_ACTION_CALL
        );

        expect(of('git.diff')).toEqual([{ cwd: FOLDER, scope: 'worktree', path: 'src/a.ts', omitNewText: true, staged: false, ignoreWhitespace: false }]);
        expect(outcome).toMatchObject({
            status: 'completed',
            output: { oldText: 'one\ntwo\n', newText: 'one\nTWO\n' }
        });
        expect((outcome as { output: { newTextOmitted?: boolean } }).output.newTextOmitted).toBeUndefined();
    });

    test('asks again for the whole reply when the text it rebuilt is not the one the daemon checked', async () => {
        const { registry, of } = fake({
            'git.diff': ({ path, omitNewText }) => ({
                path: path ?? '',
                diff: PATCH,
                added: 1,
                deleted: 1,
                binary: false,
                oldText: 'one\ntwo\n',
                ...(omitNewText === true ? { newTextOmitted: true, newTextCheck: textCheck('one\nTWO\nthree\n') } : { newText: 'one\nTWO\nthree\n' })
            })
        });

        const outcome = await registry.execute(
            'git.diff',
            { repository: FOLDER, path: 'src/a.ts', scope: 'worktree', commit: null, staged: false, ignoreWhitespace: false, base: null },
            PERSON_ACTION_CALL
        );

        expect(of('git.diff')).toEqual([
            { cwd: FOLDER, scope: 'worktree', path: 'src/a.ts', omitNewText: true, staged: false, ignoreWhitespace: false },
            { cwd: FOLDER, scope: 'worktree', path: 'src/a.ts', staged: false, ignoreWhitespace: false }
        ]);
        expect(outcome).toMatchObject({ status: 'completed', output: { oldText: 'one\ntwo\n', newText: 'one\nTWO\nthree\n' } });
    });

    test('accepts a full reply from an older daemon and skips omitNewText for whole-commit diffs', async () => {
        const { registry, of } = fake({
            'git.diff': ({ path }) =>
                path === undefined
                    ? { path: '', diff: '', added: 0, deleted: 0, binary: false, files: [] }
                    : { path, diff: PATCH, added: 1, deleted: 1, binary: false, oldText: 'one\ntwo\n', newText: 'one\nTWO\n' }
        });

        const single = await registry.execute(
            'git.diff',
            { repository: FOLDER, path: 'src/a.ts', scope: 'worktree', commit: null, staged: false, ignoreWhitespace: false, base: null },
            PERSON_ACTION_CALL
        );
        const commit = await registry.execute(
            'git.diff',
            { repository: FOLDER, path: null, scope: 'commit', commit: 'HEAD', staged: null, ignoreWhitespace: null, base: null },
            PERSON_ACTION_CALL
        );

        expect(single).toMatchObject({ status: 'completed', output: { oldText: 'one\ntwo\n', newText: 'one\nTWO\n' } });
        expect(commit).toMatchObject({ status: 'completed' });
        expect(of('git.diff')[1]).toEqual({ cwd: FOLDER, scope: 'commit', commit: 'HEAD' });
    });
});
