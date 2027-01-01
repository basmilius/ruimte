import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeWatch } from '@adecore/agents/testing';
import type { LaunchConfigEntry, LaunchSourceFailure } from '@ruimte/contracts';
import { checkCwd } from '../agent-calls/project-paths.ts';
import { ManualTimers } from '../computer/computer-test-helpers.ts';
import { FakePtyAdapter } from '../pty/fake-pty.ts';
import { CommandApprovals } from '../sessions/command-approvals.ts';
import { SessionManager } from '../sessions/manager.ts';
import { OPEN_BOUNDS } from '../sessions/open-bounds-test-helpers.ts';
import { TEST_GIT_BASH } from '../sessions/test-helpers.ts';
import type { SessionEvent } from '../wire.ts';
import { agentLaunches } from './agent-host.ts';
import type { HeldStart } from './approval-requests.ts';
import { launchSessionIdOf, LaunchRunner } from './runner.ts';
import { managerSessions } from './sessions.ts';
import { LaunchSources, type LaunchSourceHost } from './sources.ts';
import { launchDigest, LaunchStore } from './store.ts';
import { choicesIn } from './test-helpers.ts';

type Listing = Awaited<ReturnType<LaunchSourceHost['list']>>['listings'][number];

const WEB = 'dev.harbor:compose:web';
const API = 'dev.harbor:compose:api';
const dev: LaunchConfigEntry = { id: 'dev', name: 'Dev', kind: 'service', command: 'bun run dev', shared: false };

let root: string;
let folder: string;
let adapter: FakePtyAdapter;
let manager: SessionManager;
let store: LaunchStore;
let sources: LaunchSources;
let sourceTimers: ManualTimers;
let runner: LaunchRunner;
let events: SessionEvent[];
// What the fake extension lists, and which of its sources the machine asked to tell of changes.
let listings: Listing[];
let failures: LaunchSourceFailure[];
let watched: string[];
let lists: number;

function harbor(fingerprint: string, services: readonly string[] = ['web', 'api']): Listing {
    return {
        extension: 'dev.harbor',
        source: 'compose',
        title: 'Harbor',
        watches: true,
        launches: services.map((service, index) => ({
            id: service,
            name: service,
            kind: 'service',
            spawn: { command: 'sh', args: ['-c', `harbor up ${service}`], env: { HARBOR_SERVICE: service } },
            fingerprint,
            port: 8080 + index
        }))
    };
}

beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'ruimte-launch-sources-')));
    folder = join(root, 'repo');
    await mkdir(folder, { recursive: true });

    const approvals = new CommandApprovals(join(root, 'home'));

    await approvals.load();
    listings = [harbor('digest-1')];
    failures = [];
    watched = [];
    lists = 0;
    sourceTimers = new ManualTimers();
    sources = new LaunchSources({
        timers: sourceTimers,
        host: {
            list: async () => {
                lists += 1;

                return { listings, failures };
            },
            watch: async (extension, source, _project, watch) => {
                watched.push(`${watch ? 'watch' : 'unwatch'} ${extension}/${source}`);
            }
        },
        projectOf: async (projectId) => (projectId === 'p1' ? { id: 'p1', name: 'Shop', folder } : null),
        changed: (projectId) => store.sourcesChanged(projectId)
    });
    store = new LaunchStore({
        projects: { folderOf: (projectId) => (projectId === 'p1' ? folder : null), worktreePaths: () => Promise.resolve([]) },
        approvals,
        afterSettle: choicesIn(),
        beforeStart: choicesIn(),
        seams: new FakeWatch(),
        sources
    });
    adapter = new FakePtyAdapter();
    manager = new SessionManager({ ...OPEN_BOUNDS, adapter, env: { PATH: '/usr/bin:/bin', HOME: root, SHELL: '/bin/zsh' }, findGitBash: () => TEST_GIT_BASH });

    const timers = new ManualTimers();

    runner = new LaunchRunner({
        store,
        sessions: managerSessions(manager, () => Promise.resolve(null)),
        checkCwd: (inside, cwd) => checkCwd(inside, cwd, () => Promise.resolve([])),
        clock: { now: () => timers.now, set: (run, ms) => timers.set(run, ms) },
        probe: () => Promise.resolve(true)
    });
    events = [];
    store.subscribe('c1', (event) => events.push(event));
});

afterEach(async () => {
    runner.close();
    store.closeAll();
    manager.killAll();
    await rm(root, { recursive: true, force: true });
});

/* What a source said changed, as its extension's process tells the machine. */
async function sourceChanged(next: Listing[]): Promise<void> {
    listings = next;
    await sources.refresh('p1');
}

/* A person's yes to all that waits of the source, as they read it. */
async function approveEverything(): Promise<void> {
    await store.approveSource('p1', 'dev.harbor', 'compose', await store.sourceWaiting('p1', 'dev.harbor', 'compose'));
}

describe('the launches a source of an extension lists', () => {
    test('show beside the launches of the files, in no file and with their source, and tell every client', async () => {
        await store.save('p1', 0, [dev]);

        expect((await store.resolveAll('p1')).map((resolved) => resolved.launch.id)).toEqual(['dev', WEB, API]);

        const document = await store.read('p1');

        expect(document.launches.map((launch) => launch.id)).toEqual(['dev']);
        expect(document.approved).toEqual(['dev']);
        expect(document.sourced).toEqual([
            {
                id: WEB,
                name: 'web',
                kind: 'service',
                command: "sh -c 'harbor up web'",
                env: { HARBOR_SERVICE: 'web' },
                url: 'http://localhost:8080',
                source: { extension: 'dev.harbor', id: 'compose', title: 'Harbor' }
            },
            expect.objectContaining({ id: API, url: 'http://localhost:8081' })
        ]);
        expect(watched).toEqual(['watch dev.harbor/compose']);

        const changed = events.filter((event) => event.event === 'launches.changed');

        expect(changed.at(-1)?.payload).toMatchObject({ projectId: 'p1', document: { sourced: [{ id: WEB }, { id: API }] } });
    });

    test('wait for a person, who approves one launch with its command, folder, variables and fingerprint', async () => {
        expect(await runner.start('p1', WEB, { actor: 'agent' })).toEqual({
            outcome: 'held',
            held: [
                {
                    launchId: WEB,
                    name: 'web',
                    command: "sh -c 'harbor up web'",
                    cwd: folder,
                    env: { HARBOR_SERVICE: 'web' },
                    source: { extension: 'dev.harbor', id: 'compose', title: 'Harbor' }
                }
            ]
        });
        expect(adapter.spawned).toHaveLength(0);
        expect(await runner.start('p1', WEB, { actor: 'person', approve: true })).toEqual({ outcome: 'started' });

        const pty = adapter.forSession(launchSessionIdOf('p1', WEB));

        expect(pty.options.args.at(-1)).toBe("sh -c 'harbor up web'");
        expect(pty.options.cwd).toBe(folder);
        expect(pty.options.env.HARBOR_SERVICE).toBe('web');
        expect((await store.read('p1')).approved).toEqual([WEB]);
        expect(await runner.start('p1', API, { actor: 'agent' })).toMatchObject({ outcome: 'held' });
    });

    test('tell the card of a held start how many of their source wait, and that of a launch of the files nothing', async () => {
        const starts: HeldStart[] = [];
        const carded = new LaunchRunner({
            store,
            sessions: managerSessions(manager, () => Promise.resolve(null)),
            checkCwd: (inside, cwd) => checkCwd(inside, cwd, () => Promise.resolve([])),
            holds: { held: (start) => `card-${starts.push(start)}`, answeredByStart: () => null, ended: () => undefined }
        });

        // Written before the project is read, so no person's save approved it.
        await mkdir(join(folder, '.ruimte'), { recursive: true });
        await writeFile(
            join(folder, '.ruimte/launches.json'),
            JSON.stringify({ version: 1, launches: [{ id: 'dev', name: 'Dev', kind: 'service', command: 'bun run dev' }] })
        );
        await carded.start('p1', WEB, { actor: 'person' });
        await carded.start('p1', 'dev', { actor: 'person' });
        carded.close();

        expect(starts.map(({ launchId, sourceWaiting }) => [launchId, sourceWaiting])).toEqual([
            [WEB, 2],
            ['dev', undefined]
        ]);
    });

    test('ask a person again once the fingerprint of what the source read changed, though the command stayed', async () => {
        await runner.start('p1', WEB, { actor: 'person', approve: true });
        await runner.stop('p1', WEB, { force: true });

        expect((await store.resolve('p1', WEB)).approved).toBe(true);

        await sourceChanged([harbor('digest-2')]);

        expect((await store.resolve('p1', WEB)).approved).toBe(false);
        expect((await store.read('p1')).approved).toEqual([]);
        expect(await runner.start('p1', WEB, { actor: 'agent' })).toMatchObject({ outcome: 'held', held: [{ launchId: WEB }] });

        // What was approved is the launch as the first file had it, so the first file approves it again.
        await sourceChanged([harbor('digest-1')]);

        expect((await store.resolve('p1', WEB)).approved).toBe(true);
    });

    test('are approved together as they were listed, and asked again once the source reads something else', async () => {
        const shown = await store.sourceWaiting('p1', 'dev.harbor', 'compose');

        expect(shown.map(({ launchId, name, command, cwd, env }) => [launchId, name, command, cwd, env])).toEqual([
            [WEB, 'web', "sh -c 'harbor up web'", folder, { HARBOR_SERVICE: 'web' }],
            [API, 'api', "sh -c 'harbor up api'", folder, { HARBOR_SERVICE: 'api' }]
        ]);
        // Of another source nothing waits, and a yes to it approves none of this one.
        expect(await store.sourceWaiting('p1', 'dev.harbor', 'another')).toEqual([]);
        expect(await store.approveSource('p1', 'dev.harbor', 'another', shown)).toEqual([WEB, API]);
        expect((await store.read('p1')).approved).toEqual([]);

        expect(await store.approveSource('p1', 'dev.harbor', 'compose', shown)).toEqual([]);
        expect((await store.read('p1')).approved).toEqual([WEB, API]);
        expect(await store.sourceWaiting('p1', 'dev.harbor', 'compose')).toEqual([]);

        await sourceChanged([harbor('digest-2')]);

        expect((await store.read('p1')).approved).toEqual([]);
    });

    test('are approved only as a person read them when the file changes while the list is open, though the source never said so', async () => {
        const shown = await store.sourceWaiting('p1', 'dev.harbor', 'compose');
        const [web, api] = harbor('digest-1').launches;

        // One launch changed, one stayed, and one is new.
        listings = [{ ...harbor('digest-1'), launches: [web!, { ...api!, fingerprint: 'digest-2' }, ...harbor('digest-1', ['db']).launches] }];

        expect(await store.approveSource('p1', 'dev.harbor', 'compose', shown)).toEqual([API]);
        expect((await store.read('p1')).approved).toEqual([WEB]);

        listings = [];

        expect(await store.approveSource('p1', 'dev.harbor', 'compose', shown)).toEqual([WEB, API]);
    });

    test('are read again before a start, so what starts is what the source reads now', async () => {
        await approveEverything();
        // The file changed and the source never said so.
        listings = [harbor('digest-2')];

        expect(await runner.start('p1', WEB, { actor: 'agent' })).toMatchObject({ outcome: 'held' });
        expect(adapter.spawned).toHaveLength(0);
    });

    test('approve through an answer for a launch as it was listed only while it still is that launch', async () => {
        const listed = launchDigest(await store.resolve('p1', WEB));

        await sourceChanged([harbor('digest-2')]);

        expect(await store.approveIfUnchanged('p1', WEB, listed)).toBe(false);
        expect(await store.approveIfUnchanged('p1', WEB, launchDigest(await store.resolve('p1', WEB)))).toBe(true);
    });

    test('are gone once their source stops listing them, and one that still runs can be stopped', async () => {
        await runner.start('p1', WEB, { actor: 'person', approve: true });
        await sourceChanged([]);

        expect((await store.read('p1')).sourced).toBeUndefined();
        await expect(store.resolve('p1', WEB)).rejects.toMatchObject({ code: 'launch-not-found' });
        expect(await runner.stop('p1', WEB)).toBe(1);
    });

    test('lose to a launch of the files under the same id, and never run after a chat settles', async () => {
        await store.save('p1', 0, [{ ...dev, id: WEB }]);

        expect((await store.resolveAll('p1')).map((resolved) => [resolved.launch.id, resolved.sourced === undefined])).toEqual([
            [WEB, true],
            [API, false]
        ]);
        await expect(store.inWorktree('p1', API, join(root, 'worktree'))).rejects.toMatchObject({ code: 'launch-not-a-task' });
    });

    test('run in the project folder also for an agent in a worktree, on the approval of their fingerprint, and are never approved for worktrees', async () => {
        const fix = join(root, 'worktrees', 'fix');
        const place = { path: fix, mirrors: [{ from: folder, to: fix }] };

        await mkdir(place.path, { recursive: true });
        await store.save('p1', 0, []);

        expect(await runner.start('p1', WEB, { actor: 'agent', place })).toMatchObject({ outcome: 'held', held: [{ launchId: WEB, cwd: folder }] });
        await expect(store.approveWorktrees('p1', WEB)).rejects.toMatchObject({ code: 'cwd-outside-project' });
        await expect(store.chooseBeforeStart('p1', WEB)).rejects.toMatchObject({ code: 'launch-not-a-task' });
        await expect(store.chooseAfterSettle('p1', WEB)).rejects.toMatchObject({ code: 'launch-not-a-task' });
        expect((await store.read('p1')).worktrees ?? []).toEqual([]);

        await approveEverything();
        expect(await runner.start('p1', WEB, { actor: 'agent', place })).toEqual({ outcome: 'started' });
        expect(adapter.spawned).toHaveLength(1);

        await sourceChanged([harbor('digest-2')]);
        expect((await runner.restart('p1', WEB, { actor: 'agent', place })).outcome).toBe('held');
    });

    test('read to an agent as launches with their source, held until a person approved them', async () => {
        const host = agentLaunches(store, runner, async () => null, { ownerOf: () => null, takeUnheard: () => null });

        expect((await host.list('p1')).map((launch) => [launch.launchId, launch.source, launch.approved, launch.port])).toEqual([
            [WEB, 'Harbor', false, 8080],
            [API, 'Harbor', false, 8081]
        ]);
        expect(await host.start('p1', WEB, false, null)).toMatchObject({ outcome: 'held' });

        await approveEverything();

        expect(await host.start('p1', WEB, false, null)).toEqual({ outcome: 'started' });
        expect(await host.entries('p1')).toEqual([]);
    });

    test('say to every client and to an agent which source failed and why, and stop saying so once it lists again', async () => {
        const host = agentLaunches(store, runner, async () => null, { ownerOf: () => null, takeUnheard: () => null });
        const failure: LaunchSourceFailure = {
            extension: 'dev.harbor',
            name: 'Harbor',
            source: 'compose',
            reason: 'failed',
            said: { title: 'harbor.yaml is broken' }
        };

        await store.read('p1');
        failures = [failure];
        await sourceChanged([harbor('digest-1', [])]);

        expect((await store.read('p1')).sourceFailures).toEqual([failure]);
        expect(await host.failures('p1')).toEqual([failure]);

        const told = events.filter((event) => event.event === 'launches.changed').length;

        // The launches stay the same here, so only the failure can be what changed.
        failures = [];
        await sourceChanged([harbor('digest-1', [])]);

        expect((await store.read('p1')).sourceFailures).toBeUndefined();
        expect(events.filter((event) => event.event === 'launches.changed')).toHaveLength(told + 1);
    });

    test('are read once for a source that says all the time that it changed, and not for a project let go of meanwhile', async () => {
        await store.resolveAll('p1');

        const before = lists;

        for (let said = 0; said < 20; said++) {
            sources.told('p1');
        }

        sourceTimers.advance(500);
        await sources.settled('p1');

        expect(lists).toBe(before + 1);

        sources.told('p1');
        store.closeProject('p1');
        sourceTimers.advance(500);

        expect(sourceTimers.waiting).toBe(0);
        expect(lists).toBe(before + 1);
    });

    /* Sources over a host whose lists and watches each answer when the test says so. */
    function gatedSources() {
        const listsAsked: ReturnType<typeof Promise.withResolvers<Awaited<ReturnType<LaunchSourceHost['list']>>>>[] = [];
        const watchesAsked: ReturnType<typeof Promise.withResolvers<void>>[] = [];
        const unwatched: string[] = [];
        const timers = new ManualTimers();
        const gated = new LaunchSources({
            timers,
            host: {
                list: () => {
                    const asked = Promise.withResolvers<Awaited<ReturnType<LaunchSourceHost['list']>>>();

                    listsAsked.push(asked);

                    return asked.promise;
                },
                watch: (_extension, source, _project, watch) => {
                    if (!watch) {
                        unwatched.push(source);

                        return Promise.resolve();
                    }

                    const asked = Promise.withResolvers<void>();

                    watchesAsked.push(asked);

                    return asked.promise;
                }
            },
            projectOf: async (id) => ({ id, name: 'Shop', folder: '/work' }),
            changed: () => undefined
        });
        const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

        return {
            gated,
            timers,
            watchesAsked,
            unwatched,
            turn,
            answerList: async (failed: LaunchSourceFailure[] = [], listed = [harbor('digest-1')]) => {
                await turn();
                listsAsked.at(-1)?.resolve({ listings: listed, failures: failed });
                await turn();
            },
            lists: () => listsAsked.length
        };
    }

    test('are watched again when the extension stopped while a list was on its way', async () => {
        const { gated, watchesAsked, turn, answerList } = gatedSources();

        gated.follow('p1');
        await answerList();

        const reading = gated.refresh('p1');

        await turn();
        gated.extensionChanged('dev.harbor');
        // What the process that stopped listed still comes in, and says nothing of the one that runs now.
        await answerList();
        await reading;

        expect(watchesAsked).toHaveLength(1);

        await answerList();

        expect(watchesAsked).toHaveLength(2);
    });

    test('keep the watch of the process that runs when one asked of the process before it fails late', async () => {
        const { gated, watchesAsked, unwatched, turn, answerList } = gatedSources();

        gated.follow('p1');
        await answerList();
        gated.extensionChanged('dev.harbor');
        await answerList();
        watchesAsked[1]?.resolve();
        watchesAsked[0]?.reject(new Error('The extension stopped'));
        await turn();
        void gated.refresh('p1');
        await answerList();

        expect(watchesAsked).toHaveLength(2);

        gated.release('p1');

        expect(unwatched).toEqual(['compose']);
    });

    test('are asked again for a watch that failed at the next read or once the extension runs again, never on the word of the source itself', async () => {
        const { gated, timers, watchesAsked, turn, answerList } = gatedSources();

        gated.follow('p1');
        await answerList();
        watchesAsked[0]?.reject(new Error('No'));
        await turn();

        expect(timers.waiting).toBe(0);

        // A source that says it changed and then refuses would otherwise be asked for good.
        gated.told('p1');
        timers.advance(500);
        await answerList();

        expect(watchesAsked).toHaveLength(1);

        void gated.refresh('p1');
        await answerList();

        expect(watchesAsked).toHaveLength(2);

        watchesAsked[1]?.reject(new Error('No'));
        await turn();
        gated.extensionChanged('dev.harbor');
        await answerList();

        expect(watchesAsked).toHaveLength(3);
    });

    test.each([
        ['after the list gave up on it', false],
        ['while another extension still lists', true]
    ])('are listed and watched once an extension that was slow to start runs, %s', async (_when, early) => {
        const { gated, watchesAsked, lists, turn, answerList } = gatedSources();
        const slow: LaunchSourceFailure = { extension: 'dev.harbor', name: 'Harbor', reason: 'timeout' };

        gated.follow('p1');
        await turn();

        if (early) {
            gated.extensionStarted('dev.harbor');
        }

        await answerList([slow], []);

        if (!early) {
            gated.extensionStarted('dev.harbor');
        }

        await answerList();

        expect(lists()).toBe(2);
        expect(watchesAsked).toHaveLength(1);

        gated.extensionStarted('dev.harbor');
        await turn();

        expect(lists()).toBe(2);
    });

    test('stop being followed when the project is let go of, and are asked for again when an extension changed', async () => {
        await store.resolveAll('p1');

        const before = lists;

        sources.extensionChanged('dev.harbor');
        await sources.settled('p1');

        expect(lists).toBe(before + 1);
        expect(watched).toEqual(['watch dev.harbor/compose', 'watch dev.harbor/compose']);

        store.closeProject('p1');

        expect(watched.at(-1)).toBe('unwatch dev.harbor/compose');
        expect(sources.listed('p1')).toEqual([]);
    });
});
