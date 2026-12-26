import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { fakeClaude, ManualClock } from '@adecore/agents/testing';
import type { ChatTurnItem } from '@ruimte/contracts';
import type { ProjectStore } from '../projects/project-store.ts';
import { canvasContent } from '../testing/canvas-content.ts';
import { bootTestDaemon, releasedProject, stopAll, type TestDaemon } from '../testing/test-daemon.ts';

const CHAT = 'chat-watcher';
const LEAD = 'chat-lead';
const WATCH = { id: 'b1', kind: 'shell' as const, description: 'Watch CI', command: 'gh run watch 42 --exit-status', startedAt: 1 };

const CONTENT = canvasContent([
    { id: CHAT, kind: 'chat', title: 'Watcher', x: 0, y: 0, w: 560, h: 640, provider: 'claude' },
    { id: LEAD, kind: 'chat', title: 'Lead', x: 600, y: 0, w: 560, h: 640, provider: 'claude' }
]);

let root: string;
let home: string;
let folder: string;
let store: ProjectStore;
let projectId: string;
let running: TestDaemon[];

beforeEach(async () => {
    ({ root, home, folder, store, projectId } = await releasedProject('ruimte-deliver-lost-work-', CONTENT));
    running = [];
});

afterEach(() => stopAll(running, store, root));

async function boot(): Promise<TestDaemon> {
    const daemon = await bootTestDaemon({ home, store, clock: new ManualClock(), claudeCli: fakeClaude });
    running.push(daemon);

    return daemon;
}

/* A daemon that goes down while the chat runs `gh run watch` in the background, and the one that starts after it. */
async function restartWhileWatching(before?: (daemon: TestDaemon) => Promise<void>): Promise<TestDaemon> {
    const first = await boot();
    await first.chats.create({ chatId: CHAT, provider: 'claude', cwd: folder });
    await before?.(first);
    first.chats.get(CHAT)!.thread.patchInfo({ background: [WATCH] });
    await first.chats.save(CHAT);
    await first.stop();
    running = [];

    const second = await boot();
    await second.recovered(CHAT);

    return second;
}

function wakes(daemon: TestDaemon): ChatTurnItem[] {
    return (daemon.chats.get(CHAT)?.thread.list() ?? []).filter((item): item is ChatTurnItem => item.kind === 'turn' && item.label === 'Machine restarted');
}

describe('background commands a restart took', () => {
    test('wake an idle chat once, as hop 0, with the note that names them', async () => {
        const daemon = await restartWhileWatching();
        await daemon.until(() => wakes(daemon).some((turn) => turn.state === 'done'));
        await daemon.worker.settled();

        expect(wakes(daemon)).toHaveLength(1);
        expect(wakes(daemon)[0]).toMatchObject({ origin: 'agent' });
        expect(wakes(daemon)[0]!.messageHop).toBeUndefined();
        expect(daemon.chats.get(CHAT)!.thread.get('lost:b1')).toMatchObject({
            kind: 'note',
            text: expect.stringContaining('- command "gh run watch 42 --exit-status"')
        });
        expect(daemon.outbox.list()).toEqual([]);

        await daemon.stop();
        running = [];
        const again = await boot();
        await again.recovered(CHAT);
        await again.worker.settled();

        // The record is settled now, so the next start does not even load the chat.
        expect(again.chats.get(CHAT)).toBeUndefined();
        expect(again.outbox.list()).toEqual([]);
    });

    test('owe a task child nothing, since its parent hears through the task', async () => {
        const daemon = await restartWhileWatching(async (first) => {
            await first.chats.create({ chatId: LEAD, provider: 'claude', cwd: folder });
            await first.tasks.open({ projectId, parentId: LEAD, childId: CHAT, title: 'Watch CI', prompt: 'watch' }, 1);
        });
        await daemon.worker.settled();

        expect(daemon.outbox.list().filter((entry) => entry.kind === 'deliver-lost-work')).toEqual([]);
        expect(wakes(daemon)).toEqual([]);
    });

    test('owe a node that was ended nothing', async () => {
        const first = await boot();
        await first.chats.create({ chatId: CHAT, provider: 'claude', cwd: folder });
        first.chats.get(CHAT)!.thread.patchInfo({ background: [WATCH] });
        await first.chats.save(CHAT);
        await first.lineage.put({ projectId, nodeId: CHAT, openedBy: LEAD, depth: 1, agent: true });
        await first.lineage.markEnded([CHAT]);
        await first.stop();
        running = [];

        const daemon = await boot();
        await daemon.recovered(CHAT);
        await daemon.worker.settled();

        expect(wakes(daemon)).toEqual([]);
        expect(daemon.outbox.list()).toEqual([]);
    });

    test('wait while the project is closed', async () => {
        await store.closeProject(projectId, 'client-1');
        const daemon = await restartWhileWatching();
        await daemon.worker.settled();

        expect(wakes(daemon)).toEqual([]);
        expect(daemon.outbox.list()).toMatchObject([{ kind: 'deliver-lost-work', target: CHAT, payload: { noteId: 'lost:b1' } }]);

        await store.openProject({ projectId });
        await daemon.until(() => wakes(daemon).some((turn) => turn.state === 'done'));

        expect(daemon.outbox.list()).toEqual([]);
    });
});
