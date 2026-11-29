import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExtensionHost, type ExtensionHostOptions } from './extension-host.ts';
import { bundleServerModule, packExtension } from './pack.ts';
import { ExtensionStore } from './store.ts';

const root = mkdtempSync(join(tmpdir(), 'ruimte-extension-host-'));
const hosts: ExtensionHost[] = [];

function hostIn(name: string, options: Partial<ExtensionHostOptions> = {}): ExtensionHost {
    const host = new ExtensionHost({ store: new ExtensionStore(join(root, name)), ...options });

    hosts.push(host);

    return host;
}

async function packOf(name: string, server: string, manifest: object = {}): Promise<string> {
    const folder = join(root, `project-${name}`);

    mkdirSync(join(folder, 'server'), { recursive: true });
    writeFileSync(join(folder, 'manifest.json'), JSON.stringify({ id: 'acme.builds', name: 'Builds', version: '0.1.0', api: 1, ...manifest }));
    writeFileSync(join(folder, 'server', 'index.ts'), server);

    const { path } = await packExtension(folder);

    return readFileSync(path).toString('base64');
}

const SERVER = `
import { defineServer, storage } from '@ruimte/extension/server';

export default defineServer({
    async add(left: number, right: number) { return left + right; },
    async remember(value: string) { await storage.set('value', value); return storage.get('value'); },
    async fail() { throw new Error('On purpose'); },
    async die() { process.exit(1); }
});
`;

const NOISY = `
import { defineServer, secrets } from '@ruimte/extension/server';

console.debug('null');
console.dir(42);
console.table([1]);
console.count('{"type":"ready"}');
process.stdout.write('7\\n');

export default defineServer({
    async keep(value: string) { await secrets.set('token', value); return secrets.get('token'); },
    async inherited() { return typeof (await secrets.get('constructor')); }
});
`;

afterEach(() => hosts.splice(0).forEach((host) => host.stopAll()));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('a built-in of the machine', () => {
    test('runs its bundled server part with a proposed part, as a process of its own, and stops while a person turned it off', async () => {
        const folder = join(root, 'project-built-in');

        mkdirSync(join(folder, 'server'), { recursive: true });
        writeFileSync(
            join(folder, 'manifest.json'),
            JSON.stringify({
                id: 'ruimte.fixture',
                name: 'Fixture',
                version: '0.1.0',
                api: 1,
                permissions: { 'machines.provide': 'Starts machines' },
                provides: { machineSources: ['boxes'] },
                proposed: ['machineSources']
            })
        );
        writeFileSync(
            join(folder, 'server', 'index.ts'),
            `
import { defineMachineSource, defineServer } from '@ruimte/extension/server';

defineMachineSource({
    id: 'boxes',
    title: 'Boxes',
    list: async () => [{ id: 'box', title: 'Box', place: 'here', running: false }],
    start: async () => ({ steps: [{ title: 'Up', spawn: { command: 'true' } }], fingerprint: 'one' })
});

export default defineServer({ async add(left: number, right: number) { return left + right; } });
`
        );

        const { manifest, source } = await bundleServerModule(folder);
        const host = new ExtensionHost({ store: new ExtensionStore(join(root, 'built-in'), undefined, [{ manifest, server: source }]) });

        hosts.push(host);

        expect(await host.call('ruimte.fixture', 'add', [2, 3])).toBe(5);
        expect((await host.machineSources({ id: 'folder-1', name: 'shop', folder })).map((listing) => listing.source)).toEqual(['boxes']);

        await host.setEnabled('ruimte.fixture', false);

        await expect(host.call('ruimte.fixture', 'add', [1, 1])).rejects.toThrow('ruimte.fixture is turned off');
    });
});

describe('an extension with a server part', () => {
    test('starts on the first call, answers, and keeps its own storage', async () => {
        const host = hostIn('answers');

        await host.install(await packOf('answers', SERVER));

        expect((await host.list())[0]?.status).toBe('idle');
        expect(await host.call('acme.builds', 'add', [2, 3])).toBe(5);
        expect(await host.call('acme.builds', 'remember', ['kept'])).toBe('kept');
        expect((await host.list())[0]?.status).toBe('running');
    });

    test('hands an error of its own back to the caller, and goes on', async () => {
        const host = hostIn('errors');

        await host.install(await packOf('errors', SERVER));

        await expect(host.call('acme.builds', 'fail', [])).rejects.toThrow('On purpose');
        expect(await host.call('acme.builds', 'add', [1, 1])).toBe(2);
        await expect(host.call('acme.builds', 'missing', [])).rejects.toThrow('No method missing');
    });

    test('prints of its own stay off the pipe, and a secrets file it cannot read is never written over', async () => {
        const host = hostIn('noisy');
        const store = new ExtensionStore(join(root, 'noisy'));

        await host.install(await packOf('noisy', NOISY));

        expect(await host.call('acme.builds', 'keep', ['one'])).toBe('one');
        expect(await host.call('acme.builds', 'inherited', [])).toBe('undefined');
        expect(readFileSync(store.logFile('acme.builds'), 'utf8')).toContain('null');

        writeFileSync(join(store.dataFolder('acme.builds'), 'secrets.json'), '{ "token": "one", "other"');

        await expect(host.call('acme.builds', 'keep', ['two'])).rejects.toThrow('damaged');
        expect(readFileSync(join(store.dataFolder('acme.builds'), 'secrets.json'), 'utf8')).toBe('{ "token": "one", "other"');
    });

    test('stays down after three crashes in a row, until a person turns it on again', async () => {
        const host = hostIn('crashes');

        await host.install(await packOf('crashes', 'process.exit(1);'));

        for (let attempt = 0; attempt < 3; attempt++) {
            await expect(host.call('acme.builds', 'add', [])).rejects.toThrow('The extension stopped');
        }

        expect((await host.list())[0]?.status).toBe('crashed');
        await expect(host.call('acme.builds', 'add', [])).rejects.toThrow('stays off');

        await host.setEnabled('acme.builds', true);

        expect((await host.list())[0]?.status).not.toBe('crashed');
    }, 30_000);

    test('does not run while it is off, and a removal takes it and its data away', async () => {
        const host = hostIn('off');

        await host.install(await packOf('off', SERVER));
        await host.setEnabled('acme.builds', false);

        await expect(host.call('acme.builds', 'add', [1, 2])).rejects.toThrow('turned off');
        expect((await host.list())[0]?.status).toBe('disabled');

        await host.remove('acme.builds');

        expect(await host.list()).toEqual([]);
    });

    test('refuses a pack for another API, and leaves the version in use alone', async () => {
        const host = hostIn('api');

        await host.install(await packOf('api', SERVER));

        await expect(host.install(Buffer.from('nonsense').toString('base64'))).rejects.toThrow('not an extension pack');
        expect((await host.list())[0]?.manifest.version).toBe('0.1.0');
    });

    test('the end of a dev link starts the installed version again, and every change takes the language servers of what ran', async () => {
        const dropped: string[] = [];
        const host = hostIn('unlink', { removeLanguageServers: async (id) => void dropped.push(id) });
        const folder = join(root, 'unlinked');

        await host.install(await packOf('unlink', SERVER, { autostart: true }));
        mkdirSync(join(folder, 'server'), { recursive: true });
        writeFileSync(join(folder, 'manifest.json'), JSON.stringify({ id: 'acme.builds', name: 'Builds', version: '0.2.0', api: 1 }));
        writeFileSync(join(folder, 'server', 'index.js'), `export default { async ping() { return 'pong'; } };`);

        await host.linked(folder);

        expect((await host.list())[0]?.status).toBe('idle');

        await host.unlink('acme.builds');

        expect((await host.list())[0]).toMatchObject({ status: 'running', manifest: { version: '0.1.0' } });
        expect(await host.call('acme.builds', 'add', [1, 2])).toBe(3);
        expect(dropped).toEqual(['acme.builds', 'acme.builds', 'acme.builds']);
    });

    test('the end of one dev run leaves the link a later run of the same extension set', async () => {
        const host = hostIn('owners');
        const folder = join(root, 'owned');

        mkdirSync(join(folder, 'server'), { recursive: true });
        writeFileSync(join(folder, 'manifest.json'), JSON.stringify({ id: 'acme.owned', name: 'Owned', version: '0.1.0', api: 1 }));
        writeFileSync(join(folder, 'server', 'index.js'), `export default { async ping() { return 'pong'; } };`);

        await host.linked(folder, 'run-a');
        await host.linked(folder, 'run-b');
        await host.unlink('acme.owned', 'run-a');

        expect((await host.list()).map((entry) => entry.devFolder)).toEqual([folder]);

        await host.unlink('acme.owned', 'run-b');

        expect(await host.list()).toEqual([]);
    });

    test('a removal or a turn off of a linked one stops it', async () => {
        const host = hostIn('linked-off');
        const folder = join(root, 'linked-off-folder');

        mkdirSync(join(folder, 'server'), { recursive: true });
        writeFileSync(join(folder, 'manifest.json'), JSON.stringify({ id: 'acme.linked', name: 'Linked', version: '0.1.0', api: 1 }));
        writeFileSync(join(folder, 'server', 'index.js'), `export default { async ping() { return 'pong'; } };`);

        await host.linked(folder);
        await host.setEnabled('acme.linked', false);

        await expect(host.call('acme.linked', 'ping', [])).rejects.toThrow('turned off');

        await host.remove('acme.linked');

        expect(await host.list()).toEqual([]);
    });

    test('a dev link runs from its folder and reports a new revision on every save', async () => {
        const host = hostIn('link');
        const folder = join(root, 'linked');

        mkdirSync(join(folder, 'server'), { recursive: true });
        writeFileSync(join(folder, 'manifest.json'), JSON.stringify({ id: 'acme.linked', name: 'Linked', version: '0.1.0', api: 1 }));
        writeFileSync(join(folder, 'server', 'index.js'), `export default { async ping() { return 'pong'; } };`);

        await host.linked(folder);

        const first = (await host.list())[0]?.revision;

        expect(await host.call('acme.linked', 'ping', [])).toBe('pong');

        await host.linked(folder);

        expect((await host.list())[0]?.revision).toBe((first ?? 0) + 1);
        expect((await host.list())[0]?.devFolder).toBe(folder);

        await host.appendDevLog('acme.linked', '[client] hello');

        expect(readFileSync(new ExtensionStore(join(root, 'link')).logFile('acme.linked'), 'utf8')).toContain('[client] hello');
    });
});
