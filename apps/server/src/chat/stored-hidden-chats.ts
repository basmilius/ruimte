import type { ChatCore } from '@adecore/agents/chat';
import type { ChatInfo } from '@ruimte/contracts';
import type { HiddenAgentStore } from '../projects/hidden-agents.ts';

export interface StoredHiddenChatsDeps {
    chats: Pick<ChatCore, 'list' | 'readChatInfo'>;
    hiddenAgents: Pick<HiddenAgentStore, 'all'>;
}

/* The record was written while a process may have run; without one, nothing of it is under way. */
function atRest(info: ChatInfo): ChatInfo {
    const {
        background: _background,
        delegating: _delegating,
        subagents: _subagents,
        thinking: _thinking,
        requests: _requests,
        skills: _skills,
        ...kept
    } = info;

    return {
        ...kept,
        status: info.status === 'running' || info.status === 'needs-you' ? 'idle' : info.status,
        running: false,
        activeTurnId: null,
        slashCommands: []
    };
}

/*
 * The hidden agent chats the core does not list, since nobody loaded them after a restart. A chat in a view
 * is found by its node, but of a hidden one a client knows only what `chat.list` says. One whose record is
 * gone is left out.
 */
export async function storedHiddenChats({ chats, hiddenAgents }: StoredHiddenChatsDeps): Promise<ChatInfo[]> {
    const listed = new Set(chats.list().map((info) => info.chatId));
    const missing = hiddenAgents.all().filter(({ node }) => node.kind === 'chat' && !listed.has(node.id));
    // A record that does not read costs its own chat, never the list.
    const stored = await Promise.all(missing.map(({ node }) => chats.readChatInfo(node.id).catch(() => null)));

    return stored.flatMap((info) => (info === null ? [] : [atRest(info)]));
}
