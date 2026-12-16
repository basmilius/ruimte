import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AttachmentStore, ChatStore, ChatThread } from '@adecore/agents/chat';
import { fakeClaude, inProcess, type InProcessCli } from '@adecore/agents/testing';
import type { ChatAttachResult, ChatEvent } from '@ruimte/contracts';
import { ProviderRegistry } from '../providers/registry.ts';
import { OPEN_BOUNDS } from '../sessions/open-bounds-test-helpers.ts';
import { testChatManager, type TestChatOptions } from './chat-manager-test-helpers.ts';
import { retire } from './chat-manager.fixture.test.ts';
import { ChatManager } from './chat-manager.ts';
import { ChatRecorder, RecordingStore } from './chat-test-helpers.ts';

let home: string;
let attachments: AttachmentStore;
let claude: InProcessCli;
let managers: ChatManager[];

const providers = new ProviderRegistry({ detect: async () => ({ installed: true, version: '0.0.0' }) });

function boot(extra: Partial<TestChatOptions> = {}) {
    const manager = testChatManager({
        ...OPEN_BOUNDS,
        providers,
        store: new ChatStore(home, { attachments: attachments }),
        attachments,
        spawn: claude.spawn,
        env: { PATH: process.env.PATH, HOME: home },
        ...extra
    });
    managers.push(manager);
    const recorder = new ChatRecorder();
    manager.core.subscribe('watcher', recorder.sink());
    const numbered: Array<{ seq: number; event: ChatEvent }> = [];
    manager.core.observe((event) => {
        if (event.event === 'chat.event' && event.payload.seq !== undefined) {
            numbered.push({ seq: event.payload.seq, event: event.payload.event });
        }
    });
    return { manager, recorder, numbered };
}

/* What a client holds after an attach and the events it applied since; the daemon's own thread is the model of it. */
function mirrorOf(result: ChatAttachResult): ChatThread {
    return new ChatThread(result.info, result.items);
}

beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'ruimte-chat-seq-'));
    attachments = new AttachmentStore(home);
    claude = inProcess(fakeClaude);
    managers = [];
});

afterEach(async () => {
    for (const manager of managers) {
        await retire(manager);
    }
    await rm(home, { recursive: true, force: true });
});

describe('the stream of a chat', () => {
    test('a client that comes back with any seq it saw ends with the thread a fresh attach hands out', async () => {
        const { manager, recorder, numbered } = boot();
        await manager.core.create({ chatId: 'chat', cwd: home });
        const start = manager.core.attach('chat', 'watcher');
        expect(start.seq).toBe(0);
        await manager.core.send('chat', 'hello');
        await recorder.untilIdle();
        await manager.core.send('chat', 'run: ls');
        await recorder.until(() => recorder.idle && recorder.ofKind('turn').length === 2);

        const fresh = manager.core.attach('chat', 'fresh');
        expect(fresh.seq).toBe(numbered.at(-1)!.seq);
        expect(numbered.map((line) => line.seq)).toEqual(numbered.map((_, i) => i + 1));
        for (let since = 0; since <= fresh.seq!; since++) {
            // The client as it stood at `since`, the thread it attached to with every event up to there applied.
            const mirror = mirrorOf(start);
            for (const line of numbered.slice(0, since)) {
                mirror.apply(line.event);
            }
            const back = manager.core.attach('chat', `client-${since}`, undefined, since);
            expect(back.items).toEqual([]);
            expect(back.events).toEqual(numbered.slice(since).map((line) => line.event));
            for (const event of back.events!) {
                mirror.apply(event);
            }
            expect(mirror.snapshot()).toEqual({ info: fresh.info, items: fresh.items });
        }
    });
});

describe('the record of a chat', () => {
    test('turns after its first write only go to the log, and a machine that went down without a word still reads every one', async () => {
        const store = new RecordingStore(home, { attachments });
        const first = boot({ store });
        await first.manager.core.create({ chatId: 'chat', cwd: home });
        first.manager.core.attach('chat', 'watcher');
        for (const prompt of ['one', 'two', 'three', 'four', 'five']) {
            await first.manager.core.send('chat', prompt);
            await first.recorder.untilIdle();
        }
        await first.manager.core.persisted('chat');
        expect(store.calls).toEqual(['write chat']);
        const items = first.manager.core.get('chat')!.thread.list();
        expect(items.filter((item) => item.kind === 'turn')).toHaveLength(5);

        // Down without a shutdown: nothing is folded or written on the way out.
        first.manager.core.get('chat')!.dispose();
        managers.splice(managers.indexOf(first.manager), 1);
        const second = boot();
        await second.manager.core.create({ chatId: 'chat' });
        expect(second.manager.core.get('chat')!.thread.list()).toEqual(items);
    });
});
