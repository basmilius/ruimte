import type { ChatState } from '@adecore/agents-react/state';
import type { AgentInfo, AgentStatus, ChatInfo } from '@ruimte/contracts';
import type { SessionState } from '@/state/sessions';
import { chatInfoOf } from './chat-info';

export function agentInfoOf(status: AgentStatus, live = true): AgentInfo {
    return { kind: 'claude', agentSessionId: 'a1', transcriptPath: null, status, live, updatedAt: 0 };
}

export function sessionOf(agent?: AgentInfo, attached = true): SessionState {
    return { attached, agent };
}

export function chatStateOf(status: AgentStatus, patch: Partial<ChatInfo> = {}): ChatState {
    return { info: chatInfoOf('c1', { status, ...patch }), items: {}, structure: {}, order: [] };
}
