import { beforeEach, describe, expect, test } from 'bun:test';
import type { ServerFrame } from '@ruimte/contracts';
import { Dispatcher } from '../dispatcher.ts';
import { fakeChange, FakeHostProvider } from '../hosts/host-test-helpers.ts';
import { HostError } from '../hosts/provider.ts';
import { HostRegistry } from '../hosts/registry.ts';
import { ShownChanges } from '../hosts/shown-changes.ts';
import { hostArea } from './host.ts';

const FOLDER = '/work/app';
const TREE = '/trees/lexer';
const SECRET = '/home/.ruimte/accounts';

const FAILED = { name: 'test', workflow: 'CI', state: 'failure', providerState: 'failure', hasLog: true } as const;

let provider: FakeHostProvider;
let remotes: Record<string, string>;
let branches: Record<string, string>;
let now: number;
let dispatcher: Dispatcher;

async function ask(type: string, payload: unknown): Promise<{ ok: boolean; result?: any; error?: { code: string } }> {
    const replies: ServerFrame[] = [];
    await dispatcher.handle({ id: 'phone', closed: false, send: (frame: ServerFrame) => replies.push(frame) }, JSON.stringify({ id: '1', type, payload }));

    return replies[0] as never;
}

beforeEach(() => {
    provider = new FakeHostProvider();
    provider.changeList.push(
        fakeChange('owner/app', 7, { title: 'Fix the lexer', head: 'lexer', checks: [FAILED, { ...FAILED, workflow: 'Nightly', state: 'success' }] })
    );
    provider.branches.set('lexer', 7);
    provider.logs.set('test', 'one\ntwo\nthree');
    remotes = { [FOLDER]: 'https://fake.test/owner/app', [TREE]: 'https://fake.test/owner/app', '/work/other': 'https://elsewhere.test/other' };
    branches = { [FOLDER]: 'main', [TREE]: 'lexer', '/work/other': 'lexer' };
    now = 0;
    const registry = new HostRegistry({
        providers: [provider],
        repos: async () => [{ path: FOLDER, label: 'app', kind: 'root' }],
        remoteOf: async (path) => remotes[path] ?? null,
        branchOf: async (path) => branches[path] ?? null,
        now: () => now
    });
    dispatcher = new Dispatcher();
    hostArea({
        changes: new ShownChanges(registry, () => now),
        machineHome: {
            refuse: async (path) => {
                if (path.startsWith(SECRET)) {
                    throw new Error('machine state');
                }
            }
        },
        folderOf: (projectId) => (projectId === 'app' ? FOLDER : projectId === 'home' ? SECRET : null)
    }).handlers!(dispatcher);
});

describe('host.branches', () => {
    test('answers the change of each folder, read once per repository, and nothing for another host or a branch without one', async () => {
        const answer = await ask('host.branches', { cwds: [FOLDER, TREE, '/work/other', '/work/plain'] });

        expect(answer.result.unreachable).toBeUndefined();
        expect(answer.result.branches.map(({ cwd, change }: any) => [cwd, change?.number])).toEqual([
            [FOLDER, undefined],
            [TREE, 7],
            ['/work/other', undefined],
            ['/work/plain', undefined]
        ]);
        expect(answer.result.branches[1].change.checks).toEqual({ pending: 0, success: 1, failure: 1, neutral: 0, skipped: 0 });
        expect(provider.calls).toEqual(['branches owner/app main,lexer']);
    });

    test('several clients share an answer for half a minute, and a new branch is asked about alone', async () => {
        await Promise.all([ask('host.branches', { cwds: [TREE] }), ask('host.branches', { cwds: [TREE] })]);
        await ask('host.branches', { cwds: [TREE, FOLDER] });

        expect(provider.calls).toEqual(['branches owner/app lexer', 'branches owner/app main']);

        now = 30_000;
        await ask('host.branches', { cwds: [TREE] });

        expect(provider.calls).toHaveLength(3);
    });

    test('a host out of reach is a reason and no error, asked again only by a person or after two minutes', async () => {
        provider.failure = new HostError('gh-unauthenticated', 'not signed in');

        expect((await ask('host.branches', { cwds: [TREE] })).result).toEqual({ branches: [{ cwd: TREE }], unreachable: 'gh-unauthenticated' });

        provider.failure = null;
        now = 60_000;
        expect((await ask('host.branches', { cwds: [TREE] })).result.unreachable).toBe('gh-unauthenticated');
        expect(provider.calls).toHaveLength(1);

        expect((await ask('host.branches', { cwds: [TREE], retry: true })).result.branches[0].change.number).toBe(7);
    });

    test('a repository the account cannot see shows nothing', async () => {
        provider.failure = new HostError('not-found', 'no such repository');

        expect((await ask('host.branches', { cwds: [TREE] })).result).toEqual({ branches: [{ cwd: TREE }] });
    });

    test('refuses a folder of the machine itself before it asks anyone', async () => {
        expect((await ask('host.branches', { cwds: [TREE, SECRET] })).ok).toBe(false);
        expect(provider.calls).toEqual([]);
    });
});

describe('host.change and host.checkLog', () => {
    test('reads a change of the project once for its checks and the log of one, told apart by workflow', async () => {
        const ref = 'fake:owner/app#7';

        expect((await ask('host.change', { projectId: 'app', ref })).result.change.title).toBe('Fix the lexer');

        const log = await ask('host.checkLog', { projectId: 'app', ref, check: 'test', workflow: 'Nightly', tail: 2 });

        expect(log.result).toMatchObject({ check: { workflow: 'Nightly' }, log: 'two\nthree', cut: true });
        expect(provider.calls).toEqual(['change owner/app#7', 'log owner/app test']);
        expect((await ask('host.checkLog', { projectId: 'app', ref, check: 'gone' })).error?.code).toBe('not-found');
    });

    test('reads no repository outside the project, though the account may see it', async () => {
        expect((await ask('host.change', { projectId: 'app', ref: 'fake:someone/private#1' })).error?.code).toBe('unknown-ref');
        expect((await ask('host.checkLog', { projectId: 'app', ref: 'fake:someone/private#1', check: 'test' })).error?.code).toBe('unknown-ref');
        expect(provider.calls).toEqual([]);
    });

    test('refuses a project that is not here, and one in the machine itself', async () => {
        expect((await ask('host.change', { projectId: 'gone', ref: 'fake:owner/app#7' })).error?.code).toBe('folder-missing');
        expect((await ask('host.change', { projectId: 'home', ref: 'fake:owner/app#7' })).ok).toBe(false);
        expect(provider.calls).toEqual([]);
    });
});
