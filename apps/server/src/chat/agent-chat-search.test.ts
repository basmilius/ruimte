import { expect, test } from 'bun:test';
import { ManualClock } from '@adecore/agents/testing';
import type { ChatItem, ProjectContent, ProjectView } from '@ruimte/contracts';
import { canvasContent, chatNode } from '../testing/canvas-content.ts';
import { bootTestDaemon, invokeTool, releasedProject, stopAll } from '../testing/test-daemon.ts';
import { agentChatSearch } from './agent-chat-search.ts';
import { sayAndSettle } from './lead-chat-test-helpers.ts';

function said(id: string, text: string, createdAt: number, kind: 'user' | 'assistant' = 'user'): ChatItem {
    return kind === 'user' ? { id, kind, createdAt, turnId: null, text } : { id, kind, createdAt, turnId: null, text, streaming: false };
}

function chatView(id: string, rest: Partial<Extract<ProjectView, { kind: 'chat' }>> = {}): ProjectView {
    return { kind: 'chat', id, name: `About ${id}`, node: {}, ...rest };
}

function finder(views: ProjectView[], threads: Record<string, ChatItem[] | null>, elsewhere: readonly string[] = []) {
    const content: ProjectContent = { name: 'repo', color: '#123456', views };

    return agentChatSearch(
        {
            read: async () => content,
            locate: (id) => ({ projectId: elsewhere.includes(id) ? 'p2' : 'p1', folder: '/nowhere/repo', standing: 'view', canvasId: null })
        },
        { loadedItems: () => null, readStored: async (chatId) => threads[chatId] ?? null }
    );
}

test('a search finds the newest messages first, whichever chat they stand in', async () => {
    const search = finder([chatView('old'), chatView('new')], {
        old: [said('o1', 'we drop the maps service', 1)],
        new: [said('n1', 'the MAPS service stays gone', 2, 'assistant')]
    });

    expect(await search.find('p1', 'maps service', 'me')).toEqual({
        found: [
            { chatId: 'new', title: 'About new', author: 'agent', snippet: 'the MAPS service stays gone', createdAt: 2 },
            { chatId: 'old', title: 'About old', author: 'person', snippet: 'we drop the maps service', createdAt: 1 }
        ],
        more: false,
        unread: 0
    });
});

test('a search leaves out the caller, hidden chats, hidden canvases and a chat of another project', async () => {
    const node = { id: 'peer-chat', kind: 'chat' as const, title: 'Peer', x: 0, y: 0, w: 1, h: 1 };
    const views: ProjectView[] = [
        chatView('me'),
        chatView('inline', { hidden: true }),
        chatView('foreign'),
        { kind: 'canvas', id: 'peer', name: 'Peer', hidden: true, nodes: [node], texts: [], edges: [], layouts: [] },
        chatView('open')
    ];
    const threads = Object.fromEntries(['me', 'inline', 'foreign', 'peer-chat', 'open'].map((id) => [id, [said(id, 'maps', 1)]]));
    const { found } = await finder(views, threads, ['foreign']).find('p1', 'maps', 'me');

    expect(found.map((hit) => hit.chatId)).toEqual(['open']);
});

test('a search is bounded per chat and as a whole, and says what it left out or could not read', async () => {
    const chats = Array.from({ length: 10 }, (_chat, index) => `chat-${index}`);
    const threads = Object.fromEntries(chats.map((id, chat) => [id, Array.from({ length: 5 }, (_item, i) => said(`${id}-${i}`, 'maps', chat * 10 + i))]));
    const { found, more, unread } = await finder([...chats.map((id) => chatView(id)), chatView('broken')], threads).find('p1', 'maps', 'me');

    expect(found).toHaveLength(20);
    expect(found.filter((hit) => hit.chatId === 'chat-9')).toHaveLength(3);
    expect(found[0]!.createdAt).toBe(94);
    expect({ more, unread }).toEqual({ more: true, unread: 1 });
});

test('an agent of the daemon finds and reads another chat of its project while the switch is on, until that chat is deleted', async () => {
    const both = canvasContent([chatNode('chat-lead', 'Lead', 0), chatNode('chat-maps', 'Maps', 700)]);
    const { root, home, folder, store, projectId } = await releasedProject('ruimte-agent-chat-search-', both);
    const daemon = await bootTestDaemon({ home, store, clock: new ManualClock(), installed: ['claude'] });

    try {
        await daemon.chats.create({ chatId: 'chat-maps', provider: 'claude', cwd: folder });
        await sayAndSettle(daemon, 'chat-maps', 'we drop the maps service');
        const find = () => invokeTool(daemon, 'chat-lead', 'context_list', { find: 'maps service' });
        const read = async () => (await invokeTool(daemon, 'chat-lead', 'context_read', { id: 'chat-maps' })).join('\n');

        expect((await find())[0]).toStartWith('refused\tchats-not-reachable\t');
        expect(await read()).toStartWith('refused\t');

        await daemon.bundles.machine.identity.setSwitches({ reachOpenProjects: true });
        expect(await find()).toContainEqual(expect.stringMatching(/^chat-maps\tMaps\t.*\tuser\twe drop the maps service$/));
        expect(await read()).toContain('we drop the maps service');

        await store.mutate(projectId, () => ({ content: canvasContent([chatNode('chat-lead', 'Lead', 0)]), result: null }));
        expect(await find()).toEqual(['note\tNo other chat of this project holds that text']);
        expect(await read()).toStartWith('refused\t');
    } finally {
        await stopAll([daemon], store, root);
    }
});
