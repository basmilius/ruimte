import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { EXTENSION_API_VERSION } from '@ruimte/contracts';
import { createHostMachine, hostNeeded, type HostChild, type HostMachineDeps } from './host-machine';

const HOME = '/app/host-machine';
const STORE = join(HOME, 'extensions');
const SOURCE_MANIFEST = {
    id: 'acme.boxes',
    name: 'Boxes',
    version: '0.1.0',
    api: EXTENSION_API_VERSION,
    permissions: { 'machineSources.provide': 'Starts machines' },
    provides: { machineSources: ['boxes'] }
};
const PLAIN_MANIFEST = { id: 'acme.plain', name: 'Plain', version: '0.1.0', api: EXTENSION_API_VERSION };

function disk(files: Record<string, unknown>): (path: string) => Promise<string | null> {
    return async (path) => (path in files ? JSON.stringify(files[path]) : null);
}

describe('whether the app needs its quiet machine', () => {
    test('not without an extension there, or with one that lists no machine source', async () => {
        expect(await hostNeeded(HOME, disk({}), [])).toBe(false);
        expect(
            await hostNeeded(
                HOME,
                disk({
                    [join(STORE, 'installed.json')]: ['acme.plain'],
                    [join(STORE, 'acme.plain', 'current.json')]: { hash: 'a', enabled: true },
                    [join(STORE, 'acme.plain', 'versions', 'a', 'manifest.json')]: PLAIN_MANIFEST
                }),
                [PLAIN_MANIFEST]
            )
        ).toBe(false);
    });

    test('for a dev link of a machine source that is on, read from the folder it links', async () => {
        const links = { [join(STORE, 'dev-links.json')]: { 'acme.boxes': '/work/boxes/dist' }, [join('/work/boxes/dist', 'manifest.json')]: SOURCE_MANIFEST };

        expect(await hostNeeded(HOME, disk(links), [])).toBe(true);
        expect(await hostNeeded(HOME, disk({ ...links, [join(STORE, 'dev-links-off.json')]: ['acme.boxes'] }), [])).toBe(false);
    });

    test('for a built-in of the machine that lists a machine source, unless a person turned it off or a dev link is off in its place', async () => {
        expect(await hostNeeded(HOME, disk({}), [SOURCE_MANIFEST])).toBe(true);
        expect(await hostNeeded(HOME, disk({ [join(STORE, 'built-ins-off.json')]: ['acme.boxes'] }), [SOURCE_MANIFEST])).toBe(false);
        expect(
            await hostNeeded(
                HOME,
                disk({
                    [join(STORE, 'dev-links.json')]: { 'acme.boxes': '/work/boxes/dist' },
                    [join(STORE, 'dev-links-off.json')]: ['acme.boxes'],
                    [join('/work/boxes/dist', 'manifest.json')]: SOURCE_MANIFEST
                }),
                [SOURCE_MANIFEST]
            )
        ).toBe(false);
        // The daemon of this checkout carries Dev Containers.
        expect(await hostNeeded(HOME, disk({}))).toBe(true);
    });

    test('for an installed one that is on, and not for one that is off', async () => {
        const installed = {
            [join(STORE, 'installed.json')]: ['acme.boxes'],
            [join(STORE, 'acme.boxes', 'versions', 'b', 'manifest.json')]: SOURCE_MANIFEST
        };

        expect(await hostNeeded(HOME, disk({ ...installed, [join(STORE, 'acme.boxes', 'current.json')]: { hash: 'b', enabled: false } }), [])).toBe(false);
        expect(await hostNeeded(HOME, disk({ ...installed, [join(STORE, 'acme.boxes', 'current.json')]: { hash: 'b', enabled: true } }), [])).toBe(true);
    });
});

interface Fake {
    deps: HostMachineDeps;
    spawned: number;
    killed: number;
    /* What answers on the port before the app starts anything, and whether it proves the secret. */
    before: { answers: boolean; proves: boolean };
    needed: boolean;
    exit(): void;
}

function fake(): Fake {
    let ended: () => void = () => undefined;
    const world: Fake = {
        spawned: 0,
        killed: 0,
        before: { answers: false, proves: true },
        needed: false,
        exit: () => ended(),
        deps: {
            port: 4214,
            prepare: async () => undefined,
            spawn: (): HostChild => {
                world.spawned += 1;
                world.before.answers = true;

                return {
                    kill: () => {
                        world.killed += 1;
                    },
                    exited: new Promise<void>((resolve) => {
                        ended = () => {
                            world.before.answers = false;
                            resolve();
                        };
                    })
                };
            },
            waitForHealth: async () => undefined,
            answers: async () => world.before.answers,
            provenSecret: async () => (world.before.proves ? 'host-secret' : null),
            needed: async () => world.needed
        }
    };

    return world;
}

describe('the quiet machine', () => {
    test('starts only when an extension needs it, once for every caller that asks meanwhile', async () => {
        const world = fake();
        const host = createHostMachine(world.deps);

        await host.startIfNeeded();

        expect(world.spawned).toBe(0);
        expect(host.connection()).toBeNull();

        world.needed = true;

        const [first, second] = await Promise.all([host.startIfNeeded().then(() => host.connection()), host.start()]);

        expect(world.spawned).toBe(1);
        expect(first).toEqual({ url: 'http://127.0.0.1:4214', secret: 'host-secret' });
        expect(second).toEqual({ url: 'http://127.0.0.1:4214', secret: 'host-secret' });
    });

    test('takes up a host an earlier run left behind that proves the secret, and refuses a port another program holds', async () => {
        const world = fake();

        world.before = { answers: true, proves: true };

        expect(await createHostMachine(world.deps).start()).toEqual({ url: 'http://127.0.0.1:4214', secret: 'host-secret' });
        expect(world.spawned).toBe(0);

        world.before = { answers: true, proves: false };

        await expect(createHostMachine(world.deps).start()).rejects.toThrow('Another program answers on port 4214');
    });

    test('starts again after its host ended, and ends the one it started as the app quits', async () => {
        const world = fake();
        const host = createHostMachine(world.deps);

        await host.start();
        world.exit();
        await Promise.resolve();

        expect(host.connection()).toBeNull();

        await host.start();
        host.stop();

        expect(world.spawned).toBe(2);
        expect(world.killed).toBe(1);
        expect(host.connection()).toBeNull();
    });
});
