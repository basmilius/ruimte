import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AttachmentStore, ChatStore } from '@adecore/agents/chat';
import { testChatManager } from '../chat/chat-manager-test-helpers.ts';
import type { ChatManager } from '../chat/chat-manager.ts';
import { processAlive } from '../process-test-helpers.ts';
import { ProviderRegistry } from '../providers/registry.ts';
import { OPEN_BOUNDS } from '../sessions/open-bounds-test-helpers.ts';
import { waitFor } from '../sessions/test-helpers.ts';
import { HostedChats } from './hosted-chats.ts';
import { ProcessHosts } from './hosts.ts';
import { hostCommand, startHost } from './start-host.ts';

/* What no fake can prove: that a CLI in a process of its own goes on with its turn under a second daemon. */

const providers = new ProviderRegistry({
    commands: {
        claude: ['bun', fileURLToPath(import.meta.resolve('@adecore/agents/testing/bin/fake-claude'))],
        codex: ['bun', fileURLToPath(import.meta.resolve('@adecore/agents/testing/bin/fake-codex'))]
    },
    detect: async () => ({ installed: true, version: '0.0.0' })
});

let home: string;
let open: ProcessHosts[];

interface Daemon {
    chats: ChatManager;
    stop(how: 'hand over' | 'end' | 'crash'): Promise<void>;
}

async function daemon(): Promise<Daemon> {
    const folder = join(home, 'hosts');
    const hosts = new ProcessHosts({
        folder,
        build: 'b1',
        start: (socketPath) =>
            startHost(socketPath, {
                command: hostCommand(false, process.execPath, ['--conditions=source'], join(import.meta.dir, '..')),
                cwd: home,
                logPath: join(folder, 'host.log'),
                inUnit: false
            }),
        outlives: () => true,
        newId: () => crypto.randomUUID().slice(0, 8)
    });
    open.push(hosts);
    let handsOver = false;
    const chats = testChatManager({
        ...OPEN_BOUNDS,
        providers,
        attachments: new AttachmentStore(home),
        store: new ChatStore(home),
        runner: new HostedChats({ hosts, handsOver: () => handsOver, versionOf: () => '0.0.0', newKey: () => crypto.randomUUID() }),
        contextUrl: 'http://127.0.0.1:1/context',
        env: { PATH: process.env.PATH, HOME: home }
    });
    await chats.takeOver();

    return {
        chats,
        async stop(how) {
            handsOver = how === 'hand over';

            if (how !== 'crash') {
                await chats.core.shutdown();
            }

            await hosts.leave(how === 'end' ? 'end' : 'keep');
        }
    };
}

beforeEach(async () => {
    // Short, since the path of a socket is.
    home = await realpath(await mkdtemp('/tmp/ruimte-host-'));
    open = [];
});

afterEach(async () => {
    await Promise.all(open.map((hosts) => hosts.leave('end')));
    await rm(home, { recursive: true, force: true });
});

function items(chats: ChatManager) {
    return chats.core.require('chat').thread.list();
}

/* A turn that waits for a person, and the CLI it runs in. */
async function waiting(chats: ChatManager, provider: 'claude' | 'codex'): Promise<{ pid: number; requestId: string }> {
    await chats.core.create({ chatId: 'chat', cwd: home, provider, runtimeMode: 'supervised' });
    await chats.core.send('chat', 'tool: make');
    await waitFor(() => chats.core.require('chat').info.status === 'needs-you', 'the approval', 10_000);
    const [approval] = items(chats).filter((item) => item.kind === 'approval');

    return { pid: chats.core.require('chat').pid!, requestId: approval!.requestId };
}

for (const provider of ['claude', 'codex'] as const) {
    test(`a turn of ${provider} waits through a new daemon and ends there`, async () => {
        const first = await daemon();
        const { pid, requestId } = await waiting(first.chats, provider);
        const before = items(first.chats).map((item) => item.id);
        expect(first.chats.core.outlivesHost('chat')).toBe(true);
        await first.stop('hand over');
        expect(processAlive(pid)).toBe(true);

        const { chats } = await daemon();
        const session = chats.core.require('chat');
        expect(session.pid).toBe(pid);
        expect(items(chats).map((item) => item.id)).toEqual(before);
        expect(session.info.status).toBe('needs-you');
        expect(session.approve(requestId, 'allow')).toBe(true);
        await waitFor(() => session.info.activeTurnId === null, 'the turn to end', 10_000);
        expect(items(chats).filter((item) => item.kind === 'turn')).toMatchObject([{ state: 'done' }]);
        expect(items(chats).filter((item) => item.kind === 'note')).toEqual([]);

        await chats.core.send('chat', 'and again');
        await waitFor(() => session.info.activeTurnId === null, 'the next turn to end', 10_000);
        // A host started from a checkout counts as one of another build, which no new turn starts in.
        expect(session.pid).not.toBe(pid);
        await waitFor(() => !processAlive(pid), 'the CLI of the old host to end', 10_000);
    });
}

test('a CLI ends with a daemon that stops, and with one that crashes', async () => {
    const stopped = await daemon();
    const { pid } = await waiting(stopped.chats, 'claude');
    await stopped.stop('end');
    await waitFor(() => !processAlive(pid), 'the CLI to end', 10_000);
    await rm(join(home, 'chats'), { recursive: true, force: true });

    const crashed = await daemon();
    const next = await waiting(crashed.chats, 'claude');
    await crashed.stop('crash');
    await waitFor(() => !processAlive(next.pid), 'the CLI to end', 10_000);
});
