import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NO_MACHINE } from '../testing/extensions.ts';
import { ExtensionHost } from './extension-host.ts';
import { packExtension } from './pack.ts';
import { ExtensionStore } from './store.ts';

const EXTENSIONS = join(import.meta.dir, '../../../../extensions');
const POCS = ['surfaces', 'workspace', 'chat', 'machine', 'server', 'agents', 'frame', 'themes', 'broken', 'broken-load'];
const root = mkdtempSync(join(tmpdir(), 'ruimte-extension-poc-'));
const hosts: ExtensionHost[] = [];

function hostIn(name: string): { host: ExtensionHost; home: string } {
    const home = join(root, name);
    const host = new ExtensionHost({ ...NO_MACHINE, store: new ExtensionStore(home) });

    hosts.push(host);

    return { host, home };
}

async function packOf(name: string): Promise<string> {
    const { path } = await packExtension(join(EXTENSIONS, 'poc', name));

    return readFileSync(path).toString('base64');
}

afterEach(() => hosts.splice(0).forEach((host) => host.stopAll()));
afterAll(() => {
    rmSync(root, { recursive: true, force: true });

    for (const name of POCS) {
        rmSync(join(EXTENSIONS, 'poc', name, 'dist'), { recursive: true, force: true });
    }
});

describe('the proof-of-concept extensions', () => {
    test.each(POCS)('poc-%s packs and installs', async (name) => {
        const { host } = hostIn(`install-${name}`);
        const info = await host.install(await packOf(name));

        expect(info.manifest.id).toBe(`poc.${name}`);
    });

    test('poc-server keeps storage and secrets over a restart, and its secrets are private', async () => {
        const { host, home } = hostIn('server');

        await host.install(await packOf('server'));

        expect(await host.call('poc.server', 'ping', [])).toBe('pong');
        expect(await host.call('poc.server', 'count', [])).toBe(1);
        expect(await host.call('poc.server', 'remember', ['value'])).toBe(true);

        await expect(host.call('poc.server', 'crash', [])).rejects.toThrow('The extension stopped');

        expect(await host.call('poc.server', 'count', [])).toBe(2);
        expect(statSync(join(new ExtensionStore(home).dataFolder('poc.server'), 'secrets.json')).mode & 0o077).toBe(0);
    });

    test('poc-server says something to clients, hears machine events and reads its node for an agent', async () => {
        const { host } = hostIn('events');
        const heard: unknown[] = [];

        host.subscribe('client', (event) => heard.push(event));
        await host.install(await packOf('server'));
        await host.call('poc.server', 'tick', []);

        expect(JSON.stringify(heard)).toContain('tick');

        host.forwardEvent('chat.status', { chatId: 'chat-1', info: { chatId: 'chat-1', provider: 'claude', status: 'idle', model: null, cwd: '/work' } });

        // The event goes down the same pipe ahead of this call, so it has been handled by the answer.
        expect(await host.call('poc.server', 'eventsSeen', [])).toBe(1);
        expect(await host.nodeContext('poc.server', 'fact', { fact: 'The answer is 42' })).toEqual([{ text: 'The answer is 42' }]);
    });

    test('poc-server asks the machine, within its permissions', async () => {
        const home = join(root, 'asks');
        const sent: string[] = [];
        const host = new ExtensionHost({
            ...NO_MACHINE,
            store: new ExtensionStore(home),
            asks: () => ({
                'agents.run': async () => ({ text: 'answered' }),
                'chats.list': async () => [{}, {}],
                'chats.send': async (chatId: string) => void sent.push(chatId)
            })
        });

        hosts.push(host);
        await host.install(await packOf('server'));

        expect(await host.call('poc.server', 'ask', ['hi'])).toEqual({ ok: true, value: { text: 'answered' } });
        expect(await host.call('poc.server', 'chatCount', [])).toBe(2);
        expect(await host.call('poc.server', 'poke', ['chat'])).toEqual({ ok: true });
        expect(sent).toEqual(['chat']);
    });

    test('a language server of an extension goes through the manifest, and leaves with the extension', async () => {
        const added: object[] = [];
        const removed: string[] = [];
        const host = new ExtensionHost({
            ...NO_MACHINE,
            store: new ExtensionStore(join(root, 'languages')),
            addLanguageServer: async (_id, server) => void added.push(server),
            removeLanguageServers: async (id) => void removed.push(id)
        });

        hosts.push(host);
        await host.install(await packOf('machine'));
        await host.call('poc.machine', 'addServer', []);

        expect(added).toMatchObject([{ name: 'POC language server', command: 'cat' }]);

        // An install takes the servers of what ran before it too.
        removed.length = 0;
        await host.remove('poc.machine');

        expect(removed).toEqual(['poc.machine']);
    });
});
