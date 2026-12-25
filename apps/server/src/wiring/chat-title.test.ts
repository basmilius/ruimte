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

async function hide(id: string, title: string, titleSource?: NodeTitleSource): Promise<void> {
    await store.hiddenAgents.put({ projectId, openedBy: 'named', node: chatNode(id, title, titleSource) });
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

test('a hidden agent goes by the title it was given, for Codex too, and asks no model for one', async () => {
    await hide('hidden', 'Primes', 'user');

    expect(await titleAfterTurn('hidden')).toBe('Primes');
    expect(await threadName('hidden')).toBe('Primes');
    expect(asked).toEqual([]);
});

test('a given title too long for a suggested one is clipped the same for the chat and for Codex', async () => {
    await hide('hidden', `Count\n${'x'.repeat(200)}`, 'user');

    const clipped = `Count ${'x'.repeat(73)}…`;
    expect(await titleAfterTurn('hidden')).toBe(clipped);
    expect(await threadName('hidden')).toBe(clipped);
    expect(asked).toEqual([]);
});

test.each(['named', 'view'])('a chat a person sees and titled still gets a generated title, for when they clear theirs: %s', async (chatId) => {
    expect(await titleAfterTurn(chatId)).toBe(GENERATED);
    expect(asked).toEqual(['codex']);
});

test.each(['auto', undefined] as const)('a hidden agent with a title of source %s gets a generated one', async (titleSource) => {
    await hide('hidden', 'Nightly run', titleSource);

    expect(await titleAfterTurn('hidden')).toBe(GENERATED);
    expect(asked).toEqual(['codex']);
});

test('a token that names no chat still gets a generated title', async () => {
    await hide('hidden', 'Primes', 'user');
    const lookup = spyOn(daemon.chatManager, 'chatIdForToken').mockReturnValue(null);

    try {
        expect(await titleAfterTurn('hidden')).toBe(GENERATED);
        expect(asked).toEqual(['codex']);
    } finally {
        lookup.mockRestore();
    }
});

test('of 31 Codex agents and one Grok agent with a title and three Codex chats without, only those three ask a model', async () => {
    for (let i = 0; i < 31; i++) {
        await hide(`codex-${i}`, `Task ${i}`, 'user');
        await titleAfterTurn(`codex-${i}`);
    }

    await hide('grok', 'Survey', 'user');
    await titleAfterTurn('grok', 'grok');

    for (const chatId of ['derived', 'untitled', 'in-no-project']) {
        await titleAfterTurn(chatId);
    }

    expect(asked).toEqual(['codex', 'codex', 'codex']);
});
