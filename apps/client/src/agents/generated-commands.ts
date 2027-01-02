import type { GeneratedCommands } from '@/commands/generated';

/* The rows made once per agent CLI, apart from what they do, so the start screen's chunk holds no command of a workspace. */
export const AGENT_GENERATED: readonly GeneratedCommands[] = [
    { prefix: 'agent-view-chat-', usage: 'agentViewChat' },
    { prefix: 'agent-view-terminal-', usage: 'agentViewTerminal' },
    { prefix: 'agent-chat-', usage: 'agentChat' },
    { prefix: 'agent-terminal-', usage: 'agentTerminal' }
];
