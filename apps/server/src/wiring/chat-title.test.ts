import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { rm } from 'node:fs/promises';
import { fakeAcpWith, ManualClock } from '@adecore/agents/testing';
import type { AgentKind, NodeTitleSource, ProjectNode } from '@ruimte/contracts';
import { sayAndSettle } from '../chat/lead-chat-test-helpers.ts';
import type { ProjectStore } from '../projects/project-store.ts';
import { bootTestDaemon, itemsOf, releasedProject, type TestDaemon } from '../testing/test-daemon.ts';

const GENERATED = 'Generated title';

let root: string;
let folder: string;
let projectId: string;
let store: ProjectStore;
let daemon: TestDaemon;
let asked: AgentKind[];

function chatNode(id: string, title: string, titleSource?: NodeTitleSource): ProjectNode & { kind: 'chat' } {
    return { id, kind: 'chat', title, x: 0, y: 0, w: 560, h: 640, ...(titleSource === undefined ? {} : { titleSource }) };
}

beforeEach(async () => {
    const project = await releasedProject('ruimte-chat-title-', {
        name: 'repo',
        color: '#123456',
        views: [
            {
                kind: 'canvas',
                id: 'main',
                name: 'Canvas',
                nodes: [chatNode('named', 'Reviewer', 'user'), chatNode('derived', 'hello there', 'auto'), chatNode('untitled', 'Codex')],
                texts: [],
                edges: [],
                layouts: []
            },
            { kind: 'chat', id: 'view', name: 'Release notes', titleSource: 'user', node: {} }
        ]
    });
    ({ root, folder, projectId, store } = project);
    asked = [];
    daemon = await bootTestDaemon({
        home: project.home,
        store,
        clock: new ManualClock(),
        installed: ['codex', 'grok'],
        // Every CLI but Codex runs on this fake, and the only other one here is Grok.
        claudeCli: fakeAcpWith({}),
        nameChat: async (_registry, provider) => {
            asked.push(provider);

            return GENERATED;
        }
    });
});

afterEach(async () => {
    await daemon.stop();
    store.closeAll();
    await rm(root, { recursive: true, force: true });
});

async function hide(id: string, title: string): Promise<void> {
    await store.hiddenAgents.put({ projectId, openedBy: 'named', node: chatNode(id, title, 'user') });
}

/* The title the chat has once its first turn ended. */
async function titleAfterTurn(chatId: string, provider: AgentKind = 'codex'): Promise<string | undefined> {
    await daemon.chats.create({ chatId, provider, cwd: folder });
    await sayAndSettle(daemon, chatId, 'hello there');
    await daemon.until(() => daemon.chats.get(chatId)?.info.suggestedTitle !== undefined);

    return daemon.chats.get(chatId)?.info.suggestedTitle;
}

/* What Codex calls the thread of this chat. */
async function threadName(chatId: string): Promise<string | undefined> {
    await sayAndSettle(daemon, chatId, 'name?');

    return itemsOf(daemon, chatId)
        .filter((item) => item.kind === 'assistant')
        .at(-1)?.text;
}

test.each([
    { where: 'a hidden agent', chatId: 'hidden', title: 'Primes' },
    { where: 'a node on a canvas', chatId: 'named', title: 'Reviewer' },
    { where: 'a view of its own', chatId: 'view', title: 'Release notes' }
])('$where goes by the title it was given, for Codex too, and asks no model for one', async ({ chatId, title }) => {
    await hide('hidden', 'Primes');

    expect(await titleAfterTurn(chatId)).toBe(title);
    expect(await threadName(chatId)).toBe(title);
    expect(asked).toEqual([]);
});

test('a given title too long for a suggested one is clipped the same for the chat and for Codex', async () => {
    await hide('hidden', `Count\n${'x'.repeat(200)}`);

    const clipped = `Count ${'x'.repeat(73)}…`;
    expect(await titleAfterTurn('hidden')).toBe(clipped);
    expect(await threadName('hidden')).toBe(clipped);
    expect(asked).toEqual([]);
});

test.each(['derived', 'untitled', 'in-no-project'])('a chat nobody titled still gets a generated title: %s', async (chatId) => {
    expect(await titleAfterTurn(chatId)).toBe(GENERATED);
    expect(asked).toEqual(['codex']);
});

test('a token that names no chat still gets a generated title', async () => {
    const lookup = spyOn(daemon.chatManager, 'chatIdForToken').mockReturnValue(null);

    try {
        expect(await titleAfterTurn('named')).toBe(GENERATED);
        expect(asked).toEqual(['codex']);
    } finally {
        lookup.mockRestore();
    }
});

test('of 31 Codex agents and one Grok agent with a title and three Codex chats without, only those three ask a model', async () => {
    for (let i = 0; i < 31; i++) {
        await hide(`codex-${i}`, `Task ${i}`);
        await titleAfterTurn(`codex-${i}`);
    }

    await hide('grok', 'Survey');
    await titleAfterTurn('grok', 'grok');

    for (const chatId of ['derived', 'untitled', 'in-no-project']) {
        await titleAfterTurn(chatId);
    }

    expect(asked).toEqual(['codex', 'codex', 'codex']);
});
