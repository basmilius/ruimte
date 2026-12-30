import type { ChatCore } from '@adecore/agents/chat';
import type { ChatInfo } from '@ruimte/contracts';
import type { HiddenAgentStore } from '../projects/hidden-agents.ts';

export interface StoredHiddenChatsDeps {
    chats: Pick<ChatCore, 'list' | 'readChatInfo'>;
    hiddenAgents: Pick<HiddenAgentStore, 'all'>;
    /* The chats of Home, which stand in views no client lists. */
    homeChats(): readonly string[];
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
 * The chats out of sight the core does not list, since nobody loaded them after a restart: those of hidden
 * agents and those of Home. A chat in a view is found by its node, but of these a client knows only what
 * `chat.list` says. One whose record is gone is left out.
 */
export async function storedHiddenChats({ chats, hiddenAgents, homeChats }: StoredHiddenChatsDeps): Promise<ChatInfo[]> {
    const listed = new Set(chats.list().map((info) => info.chatId));
    const hidden = hiddenAgents.all().flatMap(({ node }) => (node.kind === 'chat' ? [node.id] : []));
    const missing = [...hidden, ...homeChats()].filter((chatId) => !listed.has(chatId));
    // A record that does not read costs its own chat, never the list.
    const stored = await Promise.all(missing.map((chatId) => chats.readChatInfo(chatId).catch(() => null)));

    return stored.flatMap((info) => (info === null ? [] : [atRest(info)]));
}
