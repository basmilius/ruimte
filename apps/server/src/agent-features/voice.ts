import type { ChatCore } from '@adecore/agents/chat';
import type { AgentInfo, ChatDelivery, ChatInfo, ChatItem } from '@ruimte/contracts';
import { voiceActions } from '../actions/voice-actions.ts';
import type { AgentHost } from '../agent-calls/host.ts';
import { loadStoredChat } from '../launches/stored-chat.ts';
import type { SessionManager } from '../sessions/manager.ts';
import { defineAgentFeature } from './feature.ts';

/* A chat's items and info as they stand, whether its CLI runs or the chat is only a record; null for no chat of that id. */
interface ChatThreadHost {
    items(chatId: string): Promise<ChatItem[] | null>;
    info?(chatId: string): Promise<ChatInfo | null>;
}

/* A prompt into a chat the machine runs, the way a person's composer sends one. */
interface ChatPromptHost {
    running(chatId: string): boolean;
    /* Takes a chat that is only a record back into memory, as opening it does, without starting its CLI; false when it has no record. */
    load(chatId: string): Promise<boolean>;
    send(chatId: string, text: string, delivery: ChatDelivery | undefined): Promise<{ queued: boolean; turnId: string }>;
    /* The daemon's own `chat.clear`, stopping a turn in the way: whoever calls it asked the person first. */
    clear(chatId: string): Promise<void>;
    /* Both throw once nothing waits under the id, so an answer that came too late is told as one. */
    answer(chatId: string, requestId: string, answers: Record<string, string>): void;
    approve(chatId: string, requestId: string, decision: 'allow' | 'deny', message: string | undefined): void;
}

/* The agent a terminal runs as its hooks last told it; null for a plain shell, undefined for no session of that id. */
interface TerminalAgentHost {
    agentOf(sessionId: string): AgentInfo | null | undefined;
}

declare module '../agent-calls/host.ts' {
    interface AgentHost {
        /* The thread of a chat, loaded or only on disk, for a reader that does not attach and wakes nothing; absent on a host without chats. */
        chatThreads?: ChatThreadHost;
        /* What a terminal agent does, which Voice reads where a window would read its status. */
        terminals?: TerminalAgentHost;
        /* Prompting, clearing or answering a chat, which only Voice does through an action; an agent sends through `notify`. */
        chatPrompts?: ChatPromptHost;
    }
}

/* How a tool reads and prompts chats and asks which agent a terminal runs. */
function chatAccess(chats: ChatCore, sessions: SessionManager): Pick<AgentHost, 'chatThreads' | 'chatPrompts' | 'terminals'> {
    return {
        // A chat nobody opened since a restart is read from its record, which starts no CLI.
        chatThreads: {
            items: async (chatId) => chats.get(chatId)?.thread.list() ?? (await chats.readChat(chatId))?.items ?? null,
            info: async (chatId) => chats.get(chatId)?.info ?? (await chats.readChat(chatId))?.info ?? null
        },
        chatPrompts: {
            running: (chatId) => chats.get(chatId) !== undefined,
            load: (chatId) => loadStoredChat(chats, chatId),
            send: (chatId, text, delivery) => chats.send(chatId, text, delivery === undefined ? {} : { delivery }),
            clear: (chatId) => chats.clear(chatId, true),
            answer: (chatId, requestId, answers) => chats.answer(chatId, requestId, answers),
            approve: (chatId, requestId, decision, message) => chats.approve(chatId, requestId, decision, message)
        },
        terminals: {
            agentOf: (sessionId) => {
                const session = sessions.get(sessionId);
                return session === undefined ? undefined : (session.agent ?? null);
            }
        }
    };
}

/* Voice has no tool: it reads and prompts chats and terminals through the actions, so it carries the three ports for that. */
export const voiceFeature = defineAgentFeature({
    name: 'voice',
    actions: voiceActions,
    host: ({ agents }) => chatAccess(agents.chats, agents.sessions)
});
