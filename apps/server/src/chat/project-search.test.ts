import { describe, expect, test } from 'bun:test';
import { rm } from 'node:fs/promises';
import { ManualClock } from '@adecore/agents/testing';
import type { ChatItem, ProjectView } from '@ruimte/contracts';
import { bootTestDaemon, releasedProject } from '../testing/test-daemon.ts';
import { leadProject } from './lead-chat-test-helpers.ts';
import { chatsLocatedIn, chatsOfViews, ProjectChatSearch, type ProjectChatSearchDeps } from './project-search.ts';

function message(id: string, text: string, kind: 'user' | 'assistant' = 'user'): ChatItem {
    return kind === 'user' ? { id, kind, createdAt: 1, turnId: null, text } : { id, kind, createdAt: 1, turnId: null, text, streaming: false };
}

function setup(overrides: Partial<ProjectChatSearchDeps> = {}) {
    const stored: Record<string, ChatItem[] | Error> = {
        a: [message('a1', 'the cache is warm')],
        b: [message('b1', 'nothing here'), message('b2', 'a CACHE miss', 'assistant')]
    };
    const deps: ProjectChatSearchDeps = {
        holds: async (clientId, projectId) => clientId === 'client' && projectId === 'p1',
        chatsOf: (projectId) =>
            projectId === 'p1'
                ? [
                      { chatId: 'a', title: 'Alpha' },
                      { chatId: 'b', title: 'Beta' }
                  ]
                : [{ chatId: 'z', title: 'Other project' }],
        loadedItems: () => null,
        readStored: async (chatId) => {
            const record = stored[chatId];
            if (record instanceof Error) {
                throw record;
            }
            return record ?? null;
        },
        ...overrides
    };
    return { search: new ProjectChatSearch(deps), stored };
}

const query = { projectId: 'p1', query: 'cache', searchId: 's1' };

describe('searching the chats of a project', () => {
    test('groups the hits per chat, with the titles', async () => {
        const result = await setup().search.search(query, 'client');
        expect(result.hits.map((hit) => [hit.chatId, hit.itemId, hit.author])).toEqual([
            ['a', 'a1', 'person'],
            ['b', 'b2', 'agent']
        ]);
        expect(result.chats).toEqual([
            { chatId: 'a', title: 'Alpha' },
            { chatId: 'b', title: 'Beta' }
        ]);
        expect(result).toMatchObject({ searched: 2, failed: [], truncated: false, cancelled: false });
    });

    test('prefers the thread a session holds over the one on disk', async () => {
        const { search } = setup({ loadedItems: (chatId) => (chatId === 'a' ? [message('live', 'live cache')] : null) });
        const result = await search.search(query, 'client');
        expect(result.hits.map((hit) => hit.itemId)).toEqual(['live', 'b2']);
    });

    test('lets other work of the daemon in between two chats that are already loaded', async () => {
        const order: string[] = [];
        const { search } = setup({
            loadedItems: (chatId) => {
                order.push(chatId);

                return [message(`${chatId}1`, 'live cache')];
            }
        });
        const searching = search.search(query, 'client');
        order.length = 0;
        const other = new Promise<void>((resolve) => setImmediate(resolve)).then(() => order.push('other request'));
        const [result] = await Promise.all([searching, other]);

        expect(result.searched).toBe(2);
        expect(order.indexOf('other request')).toBeLessThan(order.lastIndexOf('b'));
    });

    test('an unreadable chat is reported and the others still searched', async () => {
        const { search, stored } = setup();
        stored.a = new Error('corrupt');
        const result = await search.search(query, 'client');
        expect(result.failed).toEqual([{ chatId: 'a', title: 'Alpha', reason: expect.any(String) }]);
        expect(result.hits.map((hit) => hit.chatId)).toEqual(['b']);
        expect(result.searched).toBe(1);
    });

    test('a cancel between two chats stops the search with what it has', async () => {
        const gate = Promise.withResolvers<readonly ChatItem[] | null>();
        let reads = 0;
        const { search } = setup({
            readStored: (chatId) => {
                reads += 1;
                return chatId === 'a' ? gate.promise : Promise.resolve([message('b2', 'cache')]);
            }
        });
        const pending = search.search(query, 'client');
        await Promise.resolve();
        await Promise.resolve();
        search.cancel('s1', 'client');
        gate.resolve([message('a1', 'cache')]);
        const result = await pending;
        expect(result.cancelled).toBe(true);
        expect(result.hits.map((hit) => hit.itemId)).toEqual(['a1']);
        expect(reads).toBe(1);
    });

    test('a cancel from another client leaves the search alone, whatever id it picked', async () => {
        const gate = Promise.withResolvers<readonly ChatItem[] | null>();
        const { search } = setup({
            holds: async () => true,
            readStored: (chatId) => (chatId === 'a' ? gate.promise : Promise.resolve([message('b2', 'cache')]))
        });
        const pending = search.search(query, 'client');
        await Promise.resolve();
        await Promise.resolve();
        search.cancel('s1', 'other');
        gate.resolve([message('a1', 'cache')]);
        const result = await pending;
        expect(result.cancelled).toBe(false);
        expect(result.hits.map((hit) => hit.itemId)).toEqual(['a1', 'b2']);
    });

    test('a search that ends does not clear the running mark of another client with the same id', async () => {
        const gate = Promise.withResolvers<readonly ChatItem[] | null>();
        const { search } = setup({
            holds: async () => true,
            readStored: (chatId) => (chatId === 'a' ? gate.promise : Promise.resolve([message('b2', 'cache')]))
        });
        const pending = search.search(query, 'client');
        await Promise.resolve();
        await Promise.resolve();
        await search.search({ ...query, query: 'nothing here', projectId: 'p2' }, 'other').catch(() => undefined);
        search.cancel('s1', 'client');
        gate.resolve([message('a1', 'cache')]);
        expect((await pending).cancelled).toBe(true);
    });

    test('a client that does not hold the project is refused', async () => {
        await expect(setup().search.search(query, 'stranger')).rejects.toMatchObject({ code: 'not-open' });
    });

    test('stops at the limit and says so', async () => {
        const { search } = setup();
        const result = await search.search({ ...query, limit: 1 }, 'client');
        expect(result.hits).toHaveLength(1);
        expect(result.truncated).toBe(true);
    });
});

describe('the chats of a project', () => {
    test('are the listed chat views and the chat nodes of canvases', () => {
        const node = { cwd: '/x' };
        const views = [
            { kind: 'chat', id: 'listed', name: 'Listed', node },
            { kind: 'chat', id: 'empty', name: 'Empty', empty: true, node },
            { kind: 'chat', id: 'inline', name: 'Inline', hidden: true, node },
            { kind: 'terminal', id: 'shell', name: 'Shell', node },
            {
                kind: 'canvas',
                id: 'main',
                name: 'Main',
                nodes: [
                    { id: 'agent', kind: 'chat', title: 'Agent' },
                    { id: 'sh', kind: 'terminal', title: 'Sh' }
                ],
                edges: []
            }
        ] as unknown as ProjectView[];
        expect(chatsOfViews(views)).toEqual([
            { chatId: 'listed', title: 'Listed' },
            { chatId: 'agent', title: 'Agent' }
        ]);
    });
});

test('a chat of the project with no thread on this machine counts as searched, not as one that failed to read', async () => {
    const { root, home, folder, store, projectId } = await releasedProject('ruimte-chat-search-', leadProject());
    const daemon = await bootTestDaemon({ home, store, clock: new ManualClock(), installed: ['claude'] });
    try {
        await daemon.request('project.open', { folder });
        expect(await daemon.request('chat.search', { ...query, projectId })).toMatchObject({ ok: true, result: { hits: [], searched: 1, failed: [] } });
    } finally {
        await daemon.stop();
        store.closeAll();
        await rm(root, { recursive: true, force: true });
    }
});

test('chats the index places in another project are left out of a search', () => {
    const chats = [
        { chatId: 'mine', title: 'Mine' },
        { chatId: 'theirs', title: 'Theirs' },
        { chatId: 'nowhere', title: 'Nowhere' }
    ];
    const places: Record<string, string> = { mine: 'p1', theirs: 'p2' };
    const locate = (chatId: string) => (chatId in places ? { projectId: places[chatId]! } : null);
    expect(chatsLocatedIn(chats, 'p1', locate)).toEqual([{ chatId: 'mine', title: 'Mine' }]);
});
