import { afterAll, afterEach, describe, expect, jest, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import type { ExtensionManifest } from '@ruimte/contracts';
import { ExtensionHost, type ExtensionHostOptions } from './extension-host.ts';
import { machineWith } from './project-calls-test-helpers.ts';
import type { ExtensionStore, StoredExtension } from './store.ts';

const root = mkdtempSync(join(tmpdir(), 'ruimte-extension-host-unit-'));
const hosts: ExtensionHost[] = [];

/* A `server/` that only says it is ready, and keeps what it was told. */
class FakeChild extends EventEmitter {
    readonly stdin = new PassThrough();
    readonly stdout = new PassThrough();
    readonly stderr = new PassThrough();
    readonly told: { type: string; id?: number; name?: string; payload?: unknown; code?: string; result?: unknown }[] = [];
    killed = false;

    constructor() {
        super();
        this.stdin.setEncoding('utf8');
        this.stdin.on('data', (chunk: string) => {
            for (const line of chunk.split('\n').filter((each) => each !== '')) {
                this.told.push(JSON.parse(line) as { type: string });
            }
        });
    }

    say(message: unknown): void {
        this.stdout.write(`${JSON.stringify(message)}\n`);
    }

    kill(): void {
        this.killed = true;
        this.emit('exit', null);
    }
}

interface Hosted {
    host: ExtensionHost;
    // Where the extension's files are, such as its `locales/`.
    folder: string;
    children: FakeChild[];
    log: () => string;
    // Holds every store read from now on, each answering what the store held when it was asked, until the returned release.
    holdReads: () => () => void;
}

function hostWith(
    manifest: Partial<ExtensionManifest>,
    options: Partial<Pick<ExtensionHostOptions, 'removeLanguageServers' | 'machine' | 'files' | 'openProjects' | 'started'>> = {},
    // With `devFolder` it is a dev link, where a proposed part works; without, one a person installed.
    stored: Partial<Pick<StoredExtension, 'devFolder'>> = {}
): Hosted {
    const folder = mkdtempSync(join(root, 'extension-'));
    const children: FakeChild[] = [];
    const extension: StoredExtension = {
        manifest: { id: 'acme.builds', name: 'Builds', version: '0.1.0', api: '1.0', ...manifest },
        hash: 'hash',
        enabled: true,
        folder,
        ...stored
    };
    let held: Promise<void> | null = null;
    const store = {
        list: async () => [extension],
        get: async (id: string) => {
            const answer = id === extension.manifest.id ? { ...extension } : null;

            await held;

            return answer;
        },
        setEnabled: async (_id: string, enabled: boolean) => {
            extension.enabled = enabled;
        },
        remove: async () => {
            rmSync(folder, { recursive: true, force: true });
        },
        serverEntry: () => join(folder, 'server', 'index.js'),
        dataFolder: () => join(folder, 'data'),
        logFile: () => join(folder, 'log.txt')
    };
    const host = new ExtensionHost({
        store: store as unknown as ExtensionStore,
        ...options,
        spawnProcess: (() => {
            const child = new FakeChild();

            children.push(child);

            return child;
        }) as never
    });

    hosts.push(host);

    // The host appends without waiting, so the file may not be there yet.
    return {
        host,
        folder,
        children,
        log: () => (existsSync(store.logFile()) ? readFileSync(store.logFile(), 'utf8') : ''),
        holdReads: () => {
            const { promise, resolve } = Promise.withResolvers<void>();

            held = promise;

            return () => {
                held = null;
                resolve();
            };
        }
    };
}

async function until(condition: () => boolean): Promise<void> {
    while (!condition()) {
        await new Promise((resolve) => setImmediate(resolve));
    }
}

/* Lets what crosses the pipes arrive while the clock stands still, until the condition holds. */
async function settled(condition: () => boolean = () => false): Promise<void> {
    for (let turn = 0; turn < 50 && !condition(); turn++) {
        await new Promise<void>((resolve) => process.nextTick(resolve));
    }
}

/* Starts the process with a first call and answers it, so what the test sends next meets one that runs. */
async function runningChild({ host, children }: Hosted, whileReady: (child: FakeChild) => void = () => undefined): Promise<FakeChild> {
    const call = host.call('acme.builds', 'add', []);

    await until(() => children.length > 0);

    const child = children[0] as FakeChild;

    child.say({ type: 'ready' });
    whileReady(child);
    await until(() => child.told.length === 1);
    child.say({ type: 'result', id: child.told[0]?.id, result: 1 });
    await call;

    return child;
}

const PROJECT = { id: 'project-1', name: 'Project', folder: '/work' };
const PROFILES: Partial<ExtensionManifest> = {
    permissions: { 'terminalProfiles.provide': 'Adds a shell' },
    provides: { terminalProfiles: ['build-shell'] }
};
const SOURCES: Partial<ExtensionManifest> = {
    permissions: { 'launchSources.provide': 'Lists builds' },
    provides: { launchSources: ['quick', 'slow'] }
};
const SERVE = { id: 'serve', name: 'Serve', kind: 'service', spawn: { command: 'sh' }, fingerprint: 'one' };

/* A process that defined both sources of `SOURCES`, and how it answers what the machine asks one of them next. */
async function sourcesRunning(hosted: Hosted): Promise<{ child: FakeChild; answer(source: string, answer: { result: unknown } | { error: unknown }): void }> {
    const child = await runningChild(hosted, (ready) => {
        ready.say({ type: 'launchSource', id: 'quick', title: 'Quick', watches: false });
        ready.say({ type: 'launchSource', id: 'slow', title: 'Slow', watches: false });
    });

    return {
        child,
        answer: (source, answer) => {
            const asked = child.told.findLast((message) => message.type === 'launchSource' && (message as { source?: string }).source === source);

            child.say({ type: 'result', id: asked?.id, ...answer });
        }
    };
}

afterEach(() => hosts.splice(0).forEach((host) => host.stopAll()));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('ExtensionHost', () => {
    test('two calls at once start one process, and a stop reaches it', async () => {
        const { host, children } = hostWith({});
        const calls = Promise.allSettled([host.call('acme.builds', 'add', []), host.call('acme.builds', 'add', [])]);

        await until(() => children.length > 0);
        children[0]?.say({ type: 'ready' });
        await until(() => children[0]?.told.length === 2);
        host.stopAll();

        expect((await calls).map((call) => call.status)).toEqual(['rejected', 'rejected']);
        expect(children).toHaveLength(1);
        expect(children[0]?.killed).toBe(true);
    });

    test('tells a process that starts to follow project.opened of the projects already open, once', async () => {
        const project = { id: 'p1', name: 'Shop', folder: '/work/shop' };
        const hosted = hostWith({ permissions: { 'projects.read': 'Follows your projects' } }, { openProjects: async () => [project] });
        const child = await runningChild(hosted);

        child.say({ type: 'subscribe', name: 'project.opened' });
        child.say({ type: 'subscribe', name: 'project.opened' });
        await until(() => child.told.some((message) => message.type === 'event'));
        // A second telling would arrive within these turns.
        await new Promise((resolve) => setImmediate(resolve));
        await new Promise((resolve) => setImmediate(resolve));

        expect(child.told.filter((message) => message.type === 'event')).toEqual([{ type: 'event', name: 'project.opened', payload: { project } }]);
    });

    test('tells each opening of a project once, and none that closed while the open ones were listed', async () => {
        const shop = { id: 'p1', name: 'Shop', folder: '/work/shop' };
        const site = { id: 'p2', name: 'Site', folder: '/work/site' };
        const listed = Promise.withResolvers<(typeof shop)[]>();
        const hosted = hostWith({ permissions: { 'projects.read': 'Follows your projects' } }, { openProjects: () => listed.promise });
        const child = await runningChild(hosted);
        const told = (): unknown[] => child.told.flatMap((message) => (message.type === 'event' ? [[message.name, message.payload]] : []));

        child.say({ type: 'subscribe', name: 'project.opened' });
        await until(() => hosted.host.follows('project.opened'));
        hosted.host.forwardEvent('project.opened', { project: shop });
        hosted.host.forwardEvent('project.closed', { project: { id: 'p2' } });
        listed.resolve([shop, site]);
        await new Promise((resolve) => setImmediate(resolve));
        hosted.host.forwardEvent('project.opened', { project: shop });
        hosted.host.forwardEvent('project.closed', { project: { id: 'p1' } });
        hosted.host.forwardEvent('project.opened', { project: shop });
        await until(() => told().length >= 3);
        await new Promise((resolve) => setImmediate(resolve));

        expect(told()).toEqual([
            ['project.opened', { project: shop }],
            ['project.closed', { project: { id: 'p1' } }],
            ['project.opened', { project: shop }]
        ]);
    });

    test('follows an event for a process only until it says its last listener stopped', async () => {
        const hosted = hostWith({ permissions: { 'git.read': 'Shows your branch' } });
        const child = await runningChild(hosted);

        child.say({ type: 'subscribe', name: 'git.changed' });
        await until(() => hosted.host.follows('git.changed'));
        child.say({ type: 'unsubscribe', name: 'git.changed' });
        await until(() => !hosted.host.follows('git.changed'));
    });

    test('hands on only the events its permissions cover', async () => {
        const hosted = hostWith({ permissions: { 'agents.status': 'Shows what your agents do' } });
        const child = await runningChild(hosted, (ready) => {
            ready.say({ type: 'subscribe', name: 'agent.status' });
            ready.say({ type: 'subscribe', name: 'chat.event' });
            ready.say({ type: 'subscribe', name: 'session.output' });
        });
        const told = { project: { id: 'project-1' }, node: { id: 'chat-1' }, status: 'needsYou' };

        hosted.host.forwardEvent('agent.status', told);
        hosted.host.forwardEvent('session.output', { sessionId: 'term-1', data: 'ls' });
        await until(() => child.told.some((message) => message.type === 'event'));

        expect(child.told.filter((message) => message.type === 'event')).toEqual([{ type: 'event', name: 'agent.status', payload: told }]);
        // The two refusals reach the log in either order, so wait for both.
        await until(() => hosted.log().includes('session.output') && hosted.log().includes('chat.event'));
        expect(hosted.log()).toContain('chat.event needs the permission chats.read');
        expect(hosted.log()).toContain('session.output is no event an extension can follow');
    });

    test('an action outside the list or the manifest is refused under its own code', async () => {
        const { host } = hostWith({ permissions: { 'launches.read': 'Lists launches' } }, {});

        await expect(host.calls.runAction('acme.builds', 'project', 'launch.start', { launch: 'web' })).rejects.toMatchObject({ code: 'permission-denied' });
        await expect(host.calls.runAction('acme.builds', 'project', 'session.write', {})).rejects.toMatchObject({ code: 'not-found' });
    });

    test('one that is turned off neither runs an action nor starts a chat', async () => {
        const ran: string[] = [];
        const { host } = hostWith(
            { permissions: { 'launches.run': 'Starts launches', 'agents.start': 'Starts chats' } },
            {
                machine: machineWith({
                    actions: { run: async (_id, _project, action) => void ran.push(action) },
                    chats: {
                        start: async () => {
                            ran.push('chat');

                            return { nodeId: 'node-1' };
                        }
                    }
                })
            }
        );

        await host.setEnabled('acme.builds', false);

        await expect(host.calls.runAction('acme.builds', 'project', 'launch.start', { launch: 'web' })).rejects.toMatchObject({ code: 'unavailable' });
        await expect(host.calls.startAgent('acme.builds', { projectId: 'project' })).rejects.toMatchObject({ code: 'unavailable' });
        expect(ran).toEqual([]);
    });

    test('an ask that came in before a turn off is not answered after it', async () => {
        const sent: unknown[] = [];
        const hosted = hostWith(
            { permissions: { 'chats.send': 'Pokes a chat' } },
            {
                machine: machineWith({
                    projects: { projectOfNode: () => 'project' },
                    chats: {
                        send: async (...args) => {
                            sent.push(args);

                            return { turnId: 'turn-1', queued: false };
                        }
                    }
                })
            }
        );
        const child = await runningChild(hosted);
        const release = hosted.holdReads();

        child.say({ type: 'ask', id: 9, method: 'project', args: ['project', 'chats.send', [{ id: 'chat-1' }, 'Hello']] });
        await new Promise((resolve) => setImmediate(resolve));
        await hosted.host.setEnabled('acme.builds', false);
        release();
        await until(() => sent.length > 0 || hosted.log().includes('chats.send'));

        expect(sent).toEqual([]);
        expect(hosted.log()).toMatch(/chats\.send.*unavailable/);
    });

    test('an action or a chat asked before a turn off that lands while the store answers neither runs nor starts', async () => {
        const ran: string[] = [];
        const hosted = hostWith(
            { permissions: { 'launches.run': 'Starts launches', 'agents.start': 'Starts chats' } },
            {
                machine: machineWith({
                    actions: { run: async (_id, _project, action) => void ran.push(action) },
                    chats: {
                        start: async () => {
                            ran.push('chat');

                            return { nodeId: 'node-1' };
                        }
                    }
                })
            }
        );
        const release = hosted.holdReads();
        const asked = Promise.allSettled([
            hosted.host.calls.runAction('acme.builds', 'project', 'launch.start', { launch: 'web' }),
            hosted.host.calls.startAgent('acme.builds', { projectId: 'project' })
        ]);

        await hosted.host.setEnabled('acme.builds', false);
        release();

        expect(await asked).toMatchObject([
            { status: 'rejected', reason: { code: 'unavailable' } },
            { status: 'rejected', reason: { code: 'unavailable' } }
        ]);
        expect(ran).toEqual([]);
    });

    test('a turn off or a removal whose language servers stay saved says so, and every client hears of it all the same', async () => {
        const heard: unknown[] = [];
        const hosted = hostWith(
            { permissions: { 'languageServers.provide': 'Adds one' } },
            {
                removeLanguageServers: async () => {
                    throw new Error('custom.json is read-only');
                }
            }
        );

        hosted.host.subscribe('client-a', (event) => void heard.push(event));

        await expect(hosted.host.setEnabled('acme.builds', false)).rejects.toThrow('stay saved: custom.json is read-only');
        expect(heard).toEqual([{ event: 'extension.changed', payload: {} }]);

        await expect(hosted.host.remove('acme.builds')).rejects.toThrow('stay saved');
        expect(heard).toHaveLength(2);
    });

    test('turning it off takes its language servers away, and turning it on starts it to add them again', async () => {
        const removed: string[] = [];
        const { host, children } = hostWith(
            { permissions: { 'languageServers.provide': 'Adds one' } },
            { removeLanguageServers: async (id) => void removed.push(id) }
        );

        await host.setEnabled('acme.builds', false);

        expect(removed).toEqual(['acme.builds']);
        expect(children).toHaveLength(0);

        const enabling = host.setEnabled('acme.builds', true);

        await until(() => children.length > 0);
        children[0]?.say({ type: 'ready' });
        await enabling;

        expect(await host.list().then((list) => list[0]?.status)).toBe('running');
    });

    test('every client hears a key once it is written, from a client or from server/', async () => {
        const hosted = hostWith({});
        const heard: unknown[] = [];

        hosted.host.subscribe('client-a', (event) => void heard.push(event));
        hosted.host.subscribe('client-b', (event) => void heard.push(event));

        const child = await runningChild(hosted);

        heard.length = 0;
        await hosted.host.storageSet('acme.builds', 'draft', { text: 'one' });
        child.say({ type: 'ask', id: 5, method: 'storage.delete', args: ['draft'] });
        await until(() => child.told.some((message) => message.type === 'answer'));

        expect(heard.filter((event) => (event as { event: string }).event === 'extension.storageChanged')).toEqual([
            { event: 'extension.storageChanged', payload: { id: 'acme.builds', key: 'draft', value: { text: 'one' } } },
            { event: 'extension.storageChanged', payload: { id: 'acme.builds', key: 'draft', value: { text: 'one' } } },
            { event: 'extension.storageChanged', payload: { id: 'acme.builds', key: 'draft' } },
            { event: 'extension.storageChanged', payload: { id: 'acme.builds', key: 'draft' } }
        ]);
    });

    test('a removal waits for the storage write under way, and refuses a new one, so nothing makes the folder again', async () => {
        const { promise: writing, resolve: letWrite } = Promise.withResolvers<void>();
        const written: string[] = [];
        const hosted = hostWith(
            {},
            {
                files: {
                    mkdir: async () => undefined,
                    readText: async () => {
                        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
                    },
                    write: async (file) => {
                        await writing;
                        written.push(file);
                    },
                    rename: async () => undefined,
                    append: async () => undefined
                }
            }
        );
        const { host } = hosted;
        const before = host.storageSet('acme.builds', 'key', 1);
        let removed = false;
        const removing = host.remove('acme.builds').then(() => (removed = true));

        await new Promise((resolve) => setImmediate(resolve));

        await expect(host.storageSet('acme.builds', 'key', 2)).rejects.toMatchObject({ code: 'unavailable' });
        expect(removed).toBe(false);

        letWrite();
        await before;
        await removing;

        expect(written).toHaveLength(1);
    });

    test('a storage file it cannot read is refused, never written over', async () => {
        const writes: string[] = [];
        let failure: Error = Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
        const { host } = hostWith(
            {},
            {
                files: {
                    mkdir: async () => undefined,
                    readText: async () => {
                        throw failure;
                    },
                    write: async (_file, text) => void writes.push(text),
                    rename: async () => undefined,
                    append: async () => undefined
                }
            }
        );

        await expect(host.storageSet('acme.builds', 'key', 1)).rejects.toMatchObject({ code: 'failed' });
        await expect(host.storageDelete('acme.builds', 'key')).rejects.toMatchObject({ code: 'failed' });
        await expect(host.storageGet('acme.builds', 'key')).rejects.toMatchObject({ code: 'failed' });

        failure = Object.assign(new Error('ENOENT: no such file'), { code: 'ENOENT' });

        await host.storageSet('acme.builds', 'key', 1);

        expect(writes).toEqual(['{"key":1}']);
    });

    test('a storage file that is no JSON object is refused, never written over', async () => {
        const { host } = hostWith({});
        const file = join(root, 'damaged-storage.json');

        await Bun.write(file, '{ "kept": tr');

        const damaged = hostWith(
            {},
            {
                files: {
                    mkdir: async () => undefined,
                    readText: async () => readFileSync(file, 'utf8'),
                    write: async () => {
                        throw new Error('Wrote over a damaged file');
                    },
                    rename: async () => undefined,
                    append: async () => undefined
                }
            }
        );

        await expect(damaged.host.storageSet('acme.builds', 'key', 1)).rejects.toMatchObject({ code: 'failed' });

        await host.storageSet('acme.builds', '__proto__', 'own');

        expect(await host.storageGet('acme.builds', '__proto__')).toBe('own');
    });

    test('an installed extension that uses a proposed part does not run, with the reason on its row', async () => {
        const { host, children } = hostWith({ ...PROFILES, proposed: ['charts'] });
        const reason =
            'This extension uses a part of Ruimte that is not final yet (charts). It works while its author develops it, and an installed extension cannot use it.';

        expect((await host.list())[0]).toMatchObject({ provenance: 'installed', refused: reason, status: 'idle' });
        await expect(host.call('acme.builds', 'add', [])).rejects.toMatchObject({ code: 'unavailable', message: reason });
        await expect(host.calls.runAction('acme.builds', 'project-1', 'launch.list', {})).rejects.toMatchObject({ code: 'unavailable', message: reason });
        expect(await host.terminalProfiles(PROJECT)).toEqual([]);
        expect(children).toEqual([]);
    });

    test('an extension whose api is a bare number, from an earlier preview, does not run, and its row still reads', async () => {
        const { host, children } = hostWith({ api: 1 });
        const [row] = await host.list();

        expect(row).toMatchObject({ manifest: { api: 1 }, refused: expect.stringContaining('earlier preview of the extension API; rebuild it for 1.0') });
        expect(row?.apiVersion).toBeUndefined();
        await expect(host.call('acme.builds', 'add', [])).rejects.toMatchObject({ code: 'unavailable' });
        expect(children).toEqual([]);
    });

    test('an extension made for a later minor of the API does not run, and its row carries the major a client of before minors reads', async () => {
        const { host, children } = hostWith({ api: '1.9999' }, {}, { devFolder: '/work/builds' });
        const [row] = await host.list();

        expect(row).toMatchObject({ manifest: { api: 1 }, apiVersion: '1.9999', refused: expect.stringContaining('needs version 1.9999') });
        await expect(host.call('acme.builds', 'add', [])).rejects.toMatchObject({ code: 'unavailable' });
        expect(children).toEqual([]);
    });

    test('the same extension under a dev link runs, with no reason on its row', async () => {
        const hosted = hostWith({ ...PROFILES, proposed: ['charts'] }, {}, { devFolder: '/work/builds' });

        await runningChild(hosted);

        expect((await hosted.host.list())[0]).toMatchObject({ provenance: 'dev-link', status: 'running' });
        expect((await hosted.host.list())[0]?.refused).toBeUndefined();
    });

    test('a launch source that fails keeps its own launches back and no others, with the reason in the log', async () => {
        const hosted = hostWith(SOURCES);

        mkdirSync(join(hosted.folder, 'locales'));
        writeFileSync(join(hosted.folder, 'locales', 'en.json'), JSON.stringify({ broken: 'The file is broken' }));
        writeFileSync(join(hosted.folder, 'locales', 'nl.json'), JSON.stringify({ broken: 'Het bestand is stuk' }));

        const { child, answer } = await sourcesRunning(hosted);
        const listing = hosted.host.launchSources(PROJECT);

        await until(() => child.told.filter((message) => message.type === 'launchSource').length === 2);
        answer('slow', { error: { t: 'broken' } });
        answer('quick', { result: [SERVE] });

        const { listings, failures } = await listing;

        expect(listings.map(({ source, launches }) => [source, launches.length])).toEqual([
            ['quick', 1],
            ['slow', 0]
        ]);
        expect(failures).toEqual([
            {
                extension: 'acme.builds',
                name: 'Builds',
                source: 'slow',
                reason: 'failed',
                said: { title: 'The file is broken', titles: { nl: 'Het bestand is stuk' } }
            }
        ]);
        await until(() => hosted.log().includes('The file is broken'));
    });

    test('a launch source says why it lists less: it stopped, it listed something that is no launch, or the process never defined it', async () => {
        const failed = { extension: 'acme.builds', name: 'Builds' };
        const hosted = hostWith(SOURCES);
        const { child, answer } = await sourcesRunning(hosted);
        const asked = (count: number): Promise<void> => until(() => child.told.filter((message) => message.type === 'launchSource').length === count);
        const refused = hosted.host.launchSources(PROJECT);

        await asked(2);
        answer('slow', { result: [SERVE, { id: 'serve' }] });
        answer('quick', { result: [SERVE] });

        expect(await refused).toMatchObject({
            listings: [{ source: 'quick' }, { source: 'slow' }],
            failures: [{ ...failed, source: 'slow', reason: 'unreadable' }]
        });

        const stopped = hosted.host.launchSources(PROJECT);

        await asked(4);
        child.emit('exit', 1);

        expect((await stopped).failures).toEqual([
            { ...failed, source: 'quick', reason: 'stopped' },
            { ...failed, source: 'slow', reason: 'stopped' }
        ]);

        const undefinedSource = hostWith(SOURCES);

        await runningChild(undefinedSource, (ready) => ready.say({ type: 'launchSource', id: 'quick', title: 'Quick', watches: false }));

        const listing = undefinedSource.host.launchSources(PROJECT);
        const running = undefinedSource.children[0];

        await until(() => running?.told.some((message) => message.type === 'launchSource') === true);
        running?.say({ type: 'result', id: running.told.findLast((message) => message.type === 'launchSource')?.id, result: [] });

        expect((await listing).failures).toEqual([{ ...failed, source: 'slow', reason: 'failed' }]);
        await until(() => undefinedSource.log().includes('slow'));
    });

    test('a launch source is not taken as watched while its process is gone, and stopping a watch then is no failure', async () => {
        const hosted = hostWith(SOURCES);
        const child = await runningChild(hosted, (ready) => ready.say({ type: 'launchSource', id: 'quick', title: 'Quick', watches: true }));

        child.emit('exit', 1);

        await expect(hosted.host.watchLaunchSource('acme.builds', 'quick', PROJECT, true)).rejects.toMatchObject({ code: 'unavailable' });
        expect(await hosted.host.watchLaunchSource('acme.builds', 'quick', PROJECT, false)).toBeUndefined();
    });

    test('a file watch the stopped process asked for late takes nothing from the one that runs now, which counts from one again', async () => {
        const watches = new Map<string, () => void>();
        const late = Promise.withResolvers<void>();
        let asked = 0;
        const port = {
            watch: async (id: string, watch: string, _projectId: string, _path: string, changed: (paths: string[]) => void) => {
                asked += 1;

                if (asked === 1) {
                    await late.promise;
                }

                watches.set(`${id}:${watch}`, () => changed(['harbor.yaml']));
            },
            unwatch: (id: string, watch: string) => void watches.delete(`${id}:${watch}`),
            unwatchAll: () => watches.clear()
        };
        const hosted = hostWith({ permissions: { 'files.read': 'Reads' } }, { machine: machineWith({ files: port as never }) });
        const ask = { type: 'ask', id: 1, method: 'project', args: ['project-1', 'files.watch', ['harbor.yaml', 1]] };
        const before = await runningChild(hosted);

        before.say(ask);
        await until(() => asked === 1);
        before.emit('exit', 1);

        const call = hosted.host.call('acme.builds', 'add', []);

        await until(() => hosted.children.length === 2);

        const now = hosted.children[1] as FakeChild;

        now.say({ type: 'ready' });
        await until(() => now.told.length === 1);
        now.say({ type: 'result', id: now.told[0]?.id, result: 1 });
        await call;
        now.say(ask);
        await until(() => watches.size === 1);
        late.resolve();
        await until(() => hosted.log().includes('files.watch answered unavailable'));

        expect(watches.size).toBe(1);

        [...watches.values()][0]?.();
        await until(() => now.told.some((message) => message.type === 'fileChanged'));

        expect(now.told.findLast((message) => message.type === 'fileChanged')).toEqual({ type: 'fileChanged', watch: 1, paths: ['harbor.yaml'] } as never);
    });

    test('says that a process runs, once what it defined is known', async () => {
        const started: string[] = [];
        const hosted = hostWith(SOURCES, { started: (id) => void started.push(id) });

        await runningChild(hosted);

        expect(started).toEqual(['acme.builds']);
    });

    test('an extension that does not come up names itself, not its sources', async () => {
        const hosted = hostWith(SOURCES);
        const listing = hosted.host.launchSources(PROJECT);

        await until(() => hosted.children.length > 0);
        hosted.children[0]?.emit('exit', 1);

        expect(await listing).toEqual({ listings: [], failures: [{ extension: 'acme.builds', name: 'Builds', reason: 'stopped' }] });
    });

    test('a launch source that never answers costs a list ten seconds, and only its own launches', async () => {
        const hosted = hostWith(SOURCES);
        const { child, answer } = await sourcesRunning(hosted);

        jest.useFakeTimers();

        try {
            const listing = hosted.host.launchSources(PROJECT);

            await settled(() => child.told.filter((message) => message.type === 'launchSource').length === 2);
            answer('quick', { result: [SERVE] });
            await settled();
            jest.advanceTimersByTime(10_000);

            const { listings, failures } = await listing;

            expect(listings.map(({ source, launches }) => [source, launches.length])).toEqual([
                ['quick', 1],
                ['slow', 0]
            ]);
            expect(failures).toEqual([{ extension: 'acme.builds', name: 'Builds', source: 'slow', reason: 'timeout' }]);
        } finally {
            jest.useRealTimers();
        }
    });

    test('a title no list has room for is cut, and one that is no text gives way to the id, both told in the log', async () => {
        const hosted = hostWith(SOURCES);
        const child = await runningChild(hosted, (ready) => {
            ready.say({ type: 'launchSource', id: 'quick', title: 'x'.repeat(100), watches: false });
            ready.say({ type: 'launchSource', id: 'slow', title: 42, watches: false });
        });
        const listing = hosted.host.launchSources(PROJECT);

        await until(() => child.told.filter((message) => message.type === 'launchSource').length === 2);

        for (const { id } of child.told.filter((message) => message.type === 'launchSource')) {
            child.say({ type: 'result', id, result: [] });
        }

        expect((await listing).listings.map(({ title }) => title)).toEqual(['x'.repeat(80), 'slow']);
        await until(() => hosted.log().includes('Ruimte shows the first 80') && hosted.log().includes('slow has no title'));
    });

    test('a profile is listed from the manifest, and takes the name and the say its process gives it', async () => {
        const hosted = hostWith(PROFILES, {}, { devFolder: '/work/builds' });

        expect(await hosted.host.terminalProfiles(PROJECT)).toEqual([{ extension: 'acme.builds', id: 'build-shell', title: 'Builds' }]);

        const child = await runningChild(hosted, (ready) => {
            ready.say({ type: 'profile', id: 'build-shell', title: 'Build shell', icon: 'hammer', available: true });
            // One the manifest does not list is no profile, whatever the process says.
            ready.say({ type: 'profile', id: 'stray', title: 'Stray', available: false });
        });
        const listing = hosted.host.terminalProfiles(PROJECT);

        await until(() => child.told.some((message) => message.type === 'profile'));
        child.say({ type: 'result', id: child.told.at(-1)?.id, result: false });

        expect(await listing).toEqual([]);
        await until(() => hosted.log().includes('stray'));
        expect(hosted.log()).toContain('defineTerminalProfile got stray, which manifest.json does not list under provides.terminalProfiles');
    });

    test('what a profile describes is checked before the machine starts it', async () => {
        const hosted = hostWith(PROFILES, {}, { devFolder: '/work/builds' });
        const child = await runningChild(hosted, (ready) => ready.say({ type: 'profile', id: 'build-shell', title: 'Build shell', available: false }));
        const context = { project: PROJECT, cwd: '/work' };
        const answered = async (result: unknown): Promise<unknown> => {
            const asked = child.told.length;
            const spawn = hosted.host.profileSpawn('acme.builds', 'build-shell', context).catch((e: unknown) => e);

            await until(() => child.told.length > asked);
            child.say({ type: 'result', id: child.told.at(-1)?.id, result });

            return spawn;
        };

        expect(await answered({ command: 'make', args: ['shell'], env: { STAGE: 'dev' } })).toEqual({
            command: 'make',
            args: ['shell'],
            env: { STAGE: 'dev' }
        });
        expect(child.told.at(-1)).toMatchObject({ type: 'profile', profile: 'build-shell', method: 'spawn', input: context });
        expect(await answered({ command: '' })).toMatchObject({ code: 'failed' });
        expect(await answered({ command: 'make', env: { 'NOT A NAME': '1' } })).toMatchObject({ code: 'failed' });
        await expect(hosted.host.profileSpawn('acme.builds', 'another', context)).rejects.toMatchObject({ code: 'not-found' });
    });

    test('a terminal opens and takes text only within the manifest, and a person picks a profile without terminals.control', async () => {
        const opened: unknown[] = [];
        const typed: unknown[] = [];
        const terminals = {
            open: async (id: string, start: object) => {
                opened.push({ id, ...start });

                return { nodeId: 'terminal-1' };
            },
            write: async (...args: unknown[]) => void typed.push(args),
            read: async () => 'screen'
        };
        const { host } = hostWith(PROFILES, { machine: machineWith({ terminals }) }, { devFolder: '/work/builds' });
        const start = { projectId: 'project-1', profile: 'build-shell' };

        await expect(host.calls.openTerminal('acme.builds', start)).rejects.toMatchObject({ code: 'permission-denied' });
        await expect(host.calls.openTerminal('acme.builds', { ...start, profile: 'another', picked: true })).rejects.toMatchObject({ code: 'not-found' });
        await expect(
            host.calls.callFor('acme.builds', { projectId: 'project-1', call: 'terminals.write', args: [{ id: 'terminal-1' }, 'ls\n'] })
        ).rejects.toMatchObject({ code: 'permission-denied' });
        expect(await host.calls.openTerminal('acme.builds', { ...start, picked: true })).toEqual({ nodeId: 'terminal-1' });
        expect(opened).toEqual([{ id: 'acme.builds', ...start, picked: true }]);
        expect(typed).toEqual([]);
    });

    test('a client reads, writes and finds the text files of a project only within the manifest', async () => {
        const written: unknown[] = [];
        const port = {
            readText: async () => ({ text: 'Hi', version: 'v1' }),
            writeText: async (...args: unknown[]) => {
                written.push(args);

                return 'v2';
            },
            find: async () => ({ paths: ['a.ts'], truncated: false })
        };
        const reads = hostWith({ permissions: { 'files.read': 'Reads' } }, { machine: machineWith({ files: port }) });
        const writes = hostWith({ permissions: { 'files.write': 'Writes' } }, { machine: machineWith({ files: port }) });
        const read = { projectId: 'project-1', call: 'files.readText', args: ['notes.md', { version: true }] };
        const find = { projectId: 'project-1', call: 'files.find', args: [{ extensions: ['ts'] }] };
        const write = { projectId: 'project-1', call: 'files.write', args: ['notes.md', 'Mine', { version: 'v1' }] };

        expect(await reads.host.calls.callFor('acme.builds', read)).toEqual({ text: 'Hi', version: 'v1' });
        expect(await reads.host.calls.callFor('acme.builds', find)).toEqual({ paths: ['a.ts'], truncated: false });
        await expect(reads.host.calls.callFor('acme.builds', write)).rejects.toMatchObject({ code: 'permission-denied' });
        await expect(writes.host.calls.callFor('acme.builds', read)).rejects.toMatchObject({ code: 'permission-denied' });
        expect(await writes.host.calls.callFor('acme.builds', write)).toBe('v2');
        expect(written).toEqual([['project-1', 'notes.md', 'Mine', 'v1']]);
    });

    test('holds a request a client names an extension in to what its manifest asks, and one it does not know to nothing', async () => {
        const { host } = hostWith({ permissions: { 'chats.read': 'Reads' } });

        expect(await host.calls.requirePermission('acme.builds', 'chats.read')).toBeUndefined();
        await expect(host.calls.requirePermission('acme.builds', 'agents.run')).rejects.toMatchObject({ code: 'permission-denied' });
        await expect(host.calls.requirePermission('acme.other', 'chats.read')).rejects.toMatchObject({ code: 'permission-denied' });
    });

    test('a line on stdout that is no message neither stops the machine nor the extension', async () => {
        const hosted = hostWith({});
        const child = await runningChild(hosted);

        child.stdout.write('null\n42\n"text"\n[]\n{"type":"result"}\n{"type":"ask","id":"x"}\n{"type":"emit"}\nplain words\n');

        const call = hosted.host.call('acme.builds', 'add', []);

        await until(() => child.told.filter((message) => message.type === 'call').length === 2);
        child.say({ type: 'result', id: child.told.at(-1)?.id, result: 2 });

        expect(await call).toBe(2);
        await until(() => hosted.log().includes('plain words'));
    });
});
