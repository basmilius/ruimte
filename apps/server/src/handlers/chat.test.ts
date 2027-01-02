import { describe, expect, test } from 'bun:test';
import type { ChatCore } from '@adecore/agents/chat';
import type { ChatToolItem, ServerFrame } from '@ruimte/contracts';
import { NewChatModeStore } from '../chat/new-chat-mode.ts';
import { Dispatcher } from '../dispatcher.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import type { ClientAccess, SessionEvent } from '../wire.ts';
import { chatArea } from './chat.ts';
import { askOnce } from './test-helpers.ts';

const LONG_CALL = { id: 'tool-1', kind: 'tool', name: 'Bash', input: {}, state: 'done', output: 'a line\n'.repeat(3000) } as ChatToolItem;

function register(started: string[], heard: Record<string, SessionEvent[]> = {}, newChatMode = new NewChatModeStore()): Dispatcher {
    const dispatcher = new Dispatcher();
    const manager = {
        composerPreferences: { set: () => undefined },
        create: async (payload: { chatId: string }) => {
            started.push(payload.chatId);
            return { chatId: payload.chatId };
        },
        attachWithBookmarks: async (chatId: string) => {
            started.push(chatId);
            return { chatId, items: [LONG_CALL], events: [{ type: 'item', item: LONG_CALL }] };
        },
        history: () => ({ items: [LONG_CALL], history: { start: 0, cursor: null } }),
        subscribe: (_clientId: string, sink: (event: SessionEvent) => void) => {
            sink({ event: 'chat.event', payload: { chatId: 'local', seq: 1, event: { type: 'item', item: LONG_CALL } } });
            return () => undefined;
        },
        toolOutput: async (chatId: string, itemId: string) => {
            started.push(chatId);
            return `whole output of ${itemId}`;
        },
        readChat: async (chatId: string) => {
            if (chatId === 'torn') {
                throw new Error('Not a record');
            }

            return chatId === 'gone' ? null : { info: { chatId, createdAt: 1000 }, items: [{ id: 'a', kind: 'assistant', text: '**Done**' }] };
        }
    } as unknown as ChatCore;
    const noMoves = (): Promise<never> => Promise.reject(new Error('Not under test'));
    const area = chatArea({
        manager,
        providers: {} as ProviderRegistry,
        beforeKill: async () => undefined,
        stopNode: async () => undefined,
        forks: { fork: noMoves, info: noMoves, handoff: noMoves, summarize: noMoves, continueOn: noMoves },
        moves: { info: noMoves, move: noMoves },
        machineOf: (nodeId) => (nodeId === 'remote' ? 'machine-b' : null),
        storedHidden: async () => [],
        starting: () => false,
        readsLeanChats: (clientId) => clientId === 'lean',
        newChatMode
    });
    area.handlers?.(dispatcher);

    for (const [clientId, events] of Object.entries(heard)) {
        area.sources?.[0]?.subscribe(clientId, (event) => events.push(event as SessionEvent));
    }

    return dispatcher;
}

function ask(dispatcher: Dispatcher, type: string, payload: unknown, access?: ClientAccess): Promise<ServerFrame> {
    return askOnce(dispatcher, { id: 'client', access }, type, payload);
}

test('the mode a client says the person picked for new chats is kept', async () => {
    const newChatMode = new NewChatModeStore();
    const dispatcher = register([], {}, newChatMode);

    expect(await ask(dispatcher, 'chat.setPreferences', { runtimeMode: 'auto', changedAt: 1 })).toMatchObject({ ok: true });
    expect(newChatMode.get()).toBe('auto');
});

describe('a chat that runs on another machine', () => {
    test('is neither created nor attached here, while a local chat is', async () => {
        const started: string[] = [];
        const dispatcher = register(started);
        expect(await ask(dispatcher, 'chat.create', { chatId: 'remote' })).toMatchObject({ ok: false, error: { code: 'node-on-other-machine' } });
        expect(await ask(dispatcher, 'chat.attach', { chatId: 'remote' })).toMatchObject({ ok: false, error: { code: 'node-on-other-machine' } });
        expect(await ask(dispatcher, 'chat.toolOutput', { chatId: 'remote', itemId: 'tool-1' })).toMatchObject({
            ok: false,
            error: { code: 'node-on-other-machine' }
        });
        expect(started).toEqual([]);

        expect(await ask(dispatcher, 'chat.create', { chatId: 'local' })).toMatchObject({ ok: true });
        expect(await ask(dispatcher, 'chat.attach', { chatId: 'local' })).toMatchObject({ ok: true });
        expect(started).toEqual(['local', 'local']);
    });
});

test('a glance at a chat has its start and its last line, and one without a readable record is left out', async () => {
    const started: string[] = [];

    expect(await ask(register(started), 'chat.glances', { chatIds: ['local', 'gone', 'torn'] })).toMatchObject({
        ok: true,
        result: { glances: { local: { startedAt: 1000, line: 'Done' } } }
    });
    expect(started).toEqual([]);
});

describe('the whole output of a tool call', () => {
    test('is refused to another machine that works here, as every chat request is', async () => {
        const started: string[] = [];
        const dispatcher = register(started);
        const peer: ClientAccess = { reachability: 'tunnel', sessionId: 'session-a', peer: { machineId: 'machine-a' } };

        expect(await ask(dispatcher, 'chat.toolOutput', { chatId: 'local', itemId: 'tool-1' }, peer)).toMatchObject({
            ok: false,
            error: { code: 'forbidden' }
        });
        expect(await ask(dispatcher, 'chat.attach', { chatId: 'local' }, peer)).toMatchObject({ ok: false, error: { code: 'forbidden' } });
        expect(started).toEqual([]);
        expect(dispatcher.peerTypes()).not.toContain('chat.toolOutput');
    });
});

describe('a long tool output', () => {
    const whole = { output: LONG_CALL.output };
    const cut = { outputRef: { bytes: LONG_CALL.output!.length } };

    test.each([
        ['lean', cut],
        ['older', whole]
    ])('reaches a client that is %s the same way live, on an attach and in its history', async (client, item) => {
        const events: SessionEvent[] = [];
        const dispatcher = register([], { [client]: events });

        expect(events).toMatchObject([{ payload: { seq: 1, event: { item } } }]);
        expect(await askOnce(dispatcher, { id: client }, 'chat.attach', { chatId: 'local' })).toMatchObject({
            result: { items: [item], events: [{ type: 'item', item }] }
        });
        expect(await askOnce(dispatcher, { id: client }, 'chat.history', { chatId: 'local', cursor: '1' })).toMatchObject({ result: { items: [item] } });
    });
});
