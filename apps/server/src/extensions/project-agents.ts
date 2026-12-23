import { chatActivity, extensionAgentStatus, type AgentInfo, type ChatInfo, type ViewSessionNode } from '@ruimte/contracts';
import type { AgentActivity, AgentStatus, ProjectAgent } from '../../../../packages/extension/project';

/* What an agent does in the two words an extension reads, the same in `agents.list` and in `agent.status`. */
export interface AgentReading {
    status: AgentStatus;
    activity: AgentActivity;
}

type ReadChat = Pick<ChatInfo, 'status' | 'requests' | 'delegating' | 'background' | 'activeTurnId'>;

const ACTIVITIES: Readonly<Record<string, AgentActivity | undefined>> = { working: 'turn', delegating: 'delegating', background: 'background' };

export function readingOfChat(info: ReadChat): AgentReading {
    const status = extensionAgentStatus(info.status, (info.requests?.length ?? 0) > 0);

    // Waiting on a person outranks what goes on beside it, and what ended works on nothing.
    return { status, activity: status === 'needsYou' || status === 'stopped' ? null : (ACTIVITIES[chatActivity(info)] ?? null) };
}

/* The agent in a terminal, or null once its CLI is gone: a shell is no agent, and a record its CLI left behind works on nothing. */
export function readingOfTerminal(agent: Pick<AgentInfo, 'live' | 'status' | 'requests'> | null | undefined): AgentReading | null {
    if (agent?.live !== true) {
        return null;
    }

    const status = extensionAgentStatus(agent.status, (agent.requests?.length ?? 0) > 0);

    return { status, activity: status === 'running' ? 'turn' : null };
}

interface AgentsOfProject {
    /* The chats and terminals of the project a person sees, in its own order. */
    nodes: readonly ViewSessionNode[];
    titleOf(nodeId: string): string;
    chats: ReadonlyMap<string, ReadChat & Pick<ChatInfo, 'provider'>>;
    terminals: ReadonlyMap<string, AgentInfo | null>;
}

/* `agents.list`: every chat, and each terminal an agent runs in. */
export function projectAgents({ nodes, titleOf, chats, terminals }: AgentsOfProject): ProjectAgent[] {
    return nodes.flatMap(({ id, kind }): ProjectAgent[] => {
        if (kind === 'terminal') {
            const agent = terminals.get(id);
            const reading = readingOfTerminal(agent);

            return reading === null ? [] : [{ id, title: titleOf(id), kind, provider: agent?.kind ?? null, ...reading }];
        }

        const info = chats.get(id);
        // A chat that never ran rests, as its node shows it.
        const reading: AgentReading = info === undefined ? { status: 'idle', activity: null } : readingOfChat(info);

        return [{ id, title: titleOf(id), kind, provider: info?.provider ?? null, ...reading }];
    });
}
