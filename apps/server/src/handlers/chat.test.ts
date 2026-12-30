import { describe, expect, test } from 'bun:test';
import type { ChatCore } from '@adecore/agents/chat';
import type { ServerFrame } from '@ruimte/contracts';
import { Dispatcher } from '../dispatcher.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import type { ClientAccess } from '../wire.ts';
import { chatArea } from './chat.ts';
import { askOnce } from './test-helpers.ts';

function register(started: string[]): Dispatcher {
    const dispatcher = new Dispatcher();
    const manager = {
        create: async (payload: { chatId: string }) => {
            started.push(payload.chatId);
            return { chatId: payload.chatId };
        },
        attachWithBookmarks: async (chatId: string) => {
            started.push(chatId);
            return { chatId };
        },
        toolOutput: async (chatId: string, itemId: string) => {
            started.push(chatId);
            return `whole output of ${itemId}`;
        },
        readChatInfo: async (chatId: string) => {
            if (chatId === 'torn') {
                throw new Error('Not a record');
            }

            return chatId === 'gone' ? null : { chatId, createdAt: 1000 };
        }
    } as unknown as ChatCore;
    const noMoves = (): Promise<never> => Promise.reject(new Error('Not under test'));
    chatArea({
        manager,
        providers: {} as ProviderRegistry,
        beforeKill: async () => undefined,
        stopNode: async () => undefined,
        forks: { fork: noMoves, info: noMoves, handoff: noMoves, summarize: noMoves, continueOn: noMoves },
        moves: { info: noMoves, move: noMoves },
        machineOf: (nodeId) => (nodeId === 'remote' ? 'machine-b' : null),
        storedHidden: async () => [],
        starting: () => false
    }).handlers?.(dispatcher);
    return dispatcher;
}

function ask(dispatcher: Dispatcher, type: string, payload: unknown, access?: ClientAccess): Promise<ServerFrame> {
    return askOnce(dispatcher, { id: 'client', access }, type, payload);
}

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

test('the start of a chat is read from its record, and one without a readable record is left out', async () => {
    const started: string[] = [];

    expect(await ask(register(started), 'chat.startTimes', { chatIds: ['local', 'gone', 'torn'] })).toMatchObject({
        ok: true,
        result: { startedAt: { local: 1000 } }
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
