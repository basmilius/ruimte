import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExtensionHost, type ExtensionHostOptions } from './extension-host.ts';
import { bundleServerModule, packExtension } from './pack.ts';
import { machineWith } from './project-calls-test-helpers.ts';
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
    writeFileSync(join(folder, 'manifest.json'), JSON.stringify({ id: 'acme.builds', name: 'Builds', version: '0.1.0', api: '1.0', ...manifest }));
    writeFileSync(join(folder, 'server', 'index.ts'), server);

    const { path } = await packExtension(folder);

    return readFileSync(path).toString('base64');
}

const SERVER = `
import { defineServer, storage, unwrap } from '@ruimte/extension/server';

export default defineServer({
    async add(left: number, right: number) { return left + right; },
    async remember(value: string) { unwrap(await storage.machine.set('value', value)); return unwrap(await storage.machine.get('value')); },
    async fail() { throw new Error('On purpose'); },
    async die() { process.exit(1); }
});
`;

const NOISY = `
import { defineServer, secrets, unwrap } from '@ruimte/extension/server';

console.debug('null');
console.dir(42);
console.table([1]);
console.count('{"type":"ready"}');
process.stdout.write('7\\n');

export default defineServer({
    async keep(value: string) { unwrap(await secrets.set('token', value)); return unwrap(await secrets.get('token')); },
    async inherited() { return typeof unwrap(await secrets.get('constructor')); }
});
`;

const RUNNER = `
import { defineServer, inProject, onEvent, unwrap } from '@ruimte/extension/server';

export default defineServer({
    async run() {
        let opened;
        const { promise, resolve } = Promise.withResolvers();

        onEvent('terminal.exited', ({ terminal, exitCode }) => resolve({ knew: opened?.id === terminal.id, exitCode }));

        const opening = inProject({ id: 'project-1' }).terminals.open({ command: 'true' });

        // Busy with something else, so the answer and the end of the command wait for it together.
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
        opened = unwrap(await opening);

        return promise;
    }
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
                api: '1.0',
                permissions: { 'machineSources.provide': 'Starts machines' },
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
    test('hears how a command ended that is over at once, after `open` told it which terminal that is', async () => {
        const ended = { project: { id: 'project-1' }, terminal: { id: 'tests' }, exitCode: 3 };
        const host: ExtensionHost = hostIn('runner', {
            machine: machineWith({
                terminals: {
                    open: async () => {
                        // As the machine holds an end until the answer went out.
                        setImmediate(() => host.forwardEvent('terminal.exited', ended));

                        return { nodeId: 'tests' };
                    }
                }
            })
        });

        await host.install(await packOf('runner', RUNNER, { permissions: { 'terminals.control': 'Runs your tests' } }));

        expect(await host.call('acme.builds', 'run', [])).toEqual({ knew: true, exitCode: 3 });
    });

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
        writeFileSync(join(folder, 'manifest.json'), JSON.stringify({ id: 'acme.builds', name: 'Builds', version: '0.2.0', api: '1.0' }));
        writeFileSync(join(folder, 'server', 'index.js'), `export default { async ping() { return 'pong'; } };`);

        await host.linked(folder);

        expect((await host.list())[0]?.status).toBe('idle');

        await host.unlink('acme.builds');

        expect((await host.list())[0]).toMatchObject({ status: 'running', manifest: { version: '0.1.0' } });
        expect(await host.call('acme.builds', 'add', [1, 2])).toBe(3);
        expect(dropped).toEqual(['acme.builds', 'acme.builds', 'acme.builds']);
    });

    test('a dev link runs from its folder and reports a new revision on every save', async () => {
        const host = hostIn('link');
        const folder = join(root, 'linked');

        mkdirSync(join(folder, 'server'), { recursive: true });
        writeFileSync(join(folder, 'manifest.json'), JSON.stringify({ id: 'acme.linked', name: 'Linked', version: '0.1.0', api: '1.0' }));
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
