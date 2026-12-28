import { afterEach, beforeEach, expect, test } from 'bun:test';
import { rm } from 'node:fs/promises';
import { ManualClock } from '@adecore/agents/testing';
import type { ChatInfo, ServerFrame } from '@ruimte/contracts';
import { projectOverlays } from '../projects/overlays.ts';
import { projectLinks } from '../projects/project-file-test-helpers.ts';
import { ProjectStore } from '../projects/project-store.ts';
import { bootTestDaemon, releasedProject, type TestDaemon } from '../testing/test-daemon.ts';
import { sayAndSettle } from './lead-chat-test-helpers.ts';

let root: string;
let home: string;
let folder: string;
let projectId: string;
let store: ProjectStore;
let daemon: TestDaemon;

async function boot(): Promise<void> {
    daemon = await bootTestDaemon({ home, store, clock: new ManualClock(), installed: ['codex'] });
}

/* The machine as it comes back over the same home, with no chat in memory. */
async function restart(): Promise<void> {
    await daemon.stop();
    store.closeAll();
    store = new ProjectStore(home, projectLinks(), projectOverlays(home));
    await boot();
}

async function listed(): Promise<ChatInfo[]> {
    const frame = (await daemon.request('chat.list', { omitCommands: true })) as Extract<ServerFrame, { ok: true }>;

    return (frame.result as { chats: ChatInfo[] }).chats;
}

beforeEach(async () => {
    const project = await releasedProject('ruimte-stored-hidden-', {
        name: 'repo',
        color: '#123456',
        views: [{ kind: 'chat', id: 'lead', name: 'Lead', node: {} }]
    });
    ({ root, home, folder, projectId, store } = project);
    await boot();
    await store.hiddenAgents.put({ projectId, openedBy: 'lead', node: { id: 'importer', kind: 'chat', title: 'Import', x: 0, y: 0, w: 1, h: 1 } });
    await daemon.chats.create({ chatId: 'importer', provider: 'codex', cwd: folder });
    await sayAndSettle(daemon, 'importer', 'hello there');
});

afterEach(async () => {
    await daemon.stop();
    store.closeAll();
    await rm(root, { recursive: true, force: true });
});

test('a finished hidden chat is still listed after a restart, at rest and with its turns', async () => {
    await restart();

    expect(daemon.chats.get('importer')).toBeUndefined();
    expect(await listed()).toEqual([
        expect.objectContaining({
            chatId: 'importer',
            provider: 'codex',
            cwd: folder,
            status: 'idle',
            running: false,
            activeTurnId: null,
            usage: expect.objectContaining({ turns: 1 })
        })
    ]);
});

test('a hidden chat that was opened again is listed once', async () => {
    await restart();
    await daemon.chats.create({ chatId: 'importer' });

    expect((await listed()).map((info) => info.chatId)).toEqual(['importer']);
});

test('a hidden chat that was removed does not come back', async () => {
    await daemon.chats.kill('importer');
    await restart();

    expect(store.hiddenAgents.get('importer')).toBeDefined();
    expect(await listed()).toEqual([]);
});
