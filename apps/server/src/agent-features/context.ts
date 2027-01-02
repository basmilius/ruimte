import { contextActions } from '../actions/context-actions.ts';
import { agentChatSearch } from '../chat/agent-chat-search.ts';
import { chatThreadsOf } from '../chat/project-search.ts';
import type { ChatFinder, ContextHost } from '../context/agent-host.ts';
import { contextToolkit } from '../tools/context-tools.ts';
import { defineAgentFeature } from './feature.ts';

declare module '../agent-calls/host.ts' {
    interface AgentHost {
        /* What a person linked into a session, which `list` and `read` answer with. */
        context?: ContextHost;
        /* Searches the chats of a project; absent on a host that keeps none. */
        chatFinder?: ChatFinder;
    }
}

export const contextFeature = defineAgentFeature({
    name: 'context',
    toolkit: contextToolkit,
    actions: contextActions,
    host: ({ agents, store }) => ({ context: agents.context, chatFinder: agentChatSearch(store, chatThreadsOf(agents.chats)) })
});
