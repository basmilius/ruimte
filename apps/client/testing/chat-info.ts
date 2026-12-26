import type { ChatInfo, ChatSubagentItem } from '@ruimte/contracts';

/* An idle Claude chat that never ran a turn, whole, so a fake machine's events pass the schema a client checks them against. */
export function chatInfoOf(chatId: string, patch: Partial<ChatInfo> = {}): ChatInfo {
    return {
        chatId,
        provider: 'claude',
        cwd: '/work/atlas',
        agentSessionId: null,
        model: null,
        selection: { model: 'model', options: {} },
        runtimeMode: 'supervised',
        status: 'idle',
        running: false,
        activeTurnId: null,
        slashCommands: [],
        usage: { turns: 0, contextTokens: 0, contextWindow: 200_000, costUsd: 0 },
        background: [],
        createdAt: 0,
        ...patch
    };
}

/* A sub-agent at work that has reported nothing yet. */
export function subagentItem(id: string, patch: Partial<ChatSubagentItem> = {}): ChatSubagentItem {
    return {
        id,
        kind: 'subagent',
        turnId: null,
        createdAt: 1,
        toolUseId: `spawn-${id}`,
        description: id,
        subagentType: null,
        prompt: null,
        background: false,
        status: 'running',
        startedAt: 1,
        finishedAt: null,
        summary: null,
        result: null,
        usage: null,
        lastTool: null,
        itemsTruncated: false,
        ...patch
    };
}
