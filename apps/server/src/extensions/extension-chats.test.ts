import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { rm } from 'node:fs/promises';
import { ManualClock } from '@adecore/agents/testing';
import { turnsOf } from '../chat/chat-test-helpers.ts';
import { leadProject, sayAndSettle, writeLeadTranscript } from '../chat/lead-chat-test-helpers.ts';
import { extensionOpener } from '../opener.ts';
import type { ProjectStore } from '../projects/project-store.ts';
import { bootTestDaemon, releasedProject, type TestDaemon } from '../testing/test-daemon.ts';
import { extensionChatControl } from './extension-chats.ts';
import { extensionFailureOf } from './refusal.ts';

const ID = 'acme.helper';

let root: string;
let home: string;
let folder: string;
let store: ProjectStore;
let projectId: string;
let daemon: TestDaemon;

beforeEach(async () => {
    ({ root, home, folder, store, projectId } = await releasedProject('ruimte-extension-chats-', leadProject()));
    await boot();
});

afterEach(async () => {
    await daemon.stop();
    store.closeAll();
    await rm(root, { recursive: true, force: true });
});

async function boot(): Promise<void> {
    daemon = await bootTestDaemon({ home, store, clock: new ManualClock(), installed: ['claude', 'codex'] });
}

/* The port on the chats of the daemon, as `wiring/extensions.ts` builds it. */
function control() {
    return extensionChatControl({
        chats: daemon.chats,
        lineage: daemon.lineage,
        starts: daemon.host.starts,
        forks: daemon.host.forks,
        summarize: (chatId) => daemon.bundles.work.summaries.summarize(chatId),
        plans: daemon.plans,
        search: { search: async () => Promise.reject(new Error('Nothing searches here')) }
    });
}

describe('what an extension does to a chat of the machine', () => {
    test('knows a chat an extension started again after a restart, from the record of the machine', async () => {
        await daemon.chats.create({ chatId: 'chat-lead', provider: 'claude', cwd: folder });
        await daemon.lineage.put({ nodeId: 'chat-lead', openedBy: extensionOpener(ID), projectId, depth: 1, agent: true });
        await sayAndSettle(daemon, 'chat-lead', 'Hello');
        await daemon.stop();
        await boot();

        expect(await control().state('chat-lead')).toEqual({ working: false, startedBy: ID, forkOf: null });
    });

    test('takes back only the message that still waits, and leaves the turn that runs alone', async () => {
        const chats = control();

        await daemon.chats.create({ chatId: 'chat-lead', provider: 'claude', cwd: folder });

        const first = await chats.send('chat-lead', 'First');
        const second = await chats.send('chat-lead', 'Second');

        expect([first.queued, second.queued]).toEqual([false, true]);
        expect(await chats.state('chat-lead')).toMatchObject({ working: true, startedBy: null });
        expect(chats.unqueue('chat-lead', first.turnId)).toBe(false);
        expect(chats.unqueue('chat-lead', second.turnId)).toBe(true);
        expect(chats.unqueue('chat-lead', second.turnId)).toBe(false);
        expect(daemon.chats.get('chat-lead')!.info.activeTurnId).toBe(first.turnId);
    });

    test('changes the model and nothing of how the chat asks', async () => {
        await daemon.chats.create({ chatId: 'chat-lead', provider: 'claude', cwd: folder, runtimeMode: 'supervised' });

        const before = daemon.chats.get('chat-lead')!.info;
        const model = daemon.host.starts
            .provider('claude')
            .catalog.list()
            .find(({ slug }) => slug !== before.selection.model)!.slug;

        control().configure('chat-lead', { model });

        expect(daemon.chats.get('chat-lead')!.info).toMatchObject({ selection: { model }, runtimeMode: 'supervised' });
        expect(() => control().configure('chat-lead', { model: 'no-such-model' })).toThrow();
    });

    test('forks a chat for the person, under the mode of the original and started by no extension', async () => {
        await daemon.chats.create({ chatId: 'chat-lead', provider: 'claude', cwd: folder, runtimeMode: 'supervised' });
        await sayAndSettle(daemon, 'chat-lead', 'Hello');

        const turns = turnsOf(daemon.chats.get('chat-lead')!.thread.list());

        await writeLeadTranscript(daemon, folder, turns);

        const { nodeId } = await control().fork('chat-lead', { turnId: null, title: 'Try it' });

        expect(await control().state(nodeId)).toEqual({ working: false, startedBy: null, forkOf: 'chat-lead' });
        expect(daemon.chats.get(nodeId)!.info.runtimeMode).toBe('supervised');

        // Claude Code writes its transcript during a turn, so only a CLI that cuts its own thread is forked at work, as `fork.test.ts` holds.
        await control().send('chat-lead', 'Go on');

        const busy = await control()
            .fork('chat-lead', { turnId: null })
            .catch((e: unknown) => extensionFailureOf(e));

        expect(busy).toMatchObject({ code: 'refused' });
    });
});
