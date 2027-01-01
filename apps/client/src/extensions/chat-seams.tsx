import type { ReactNode } from 'react';
import { SlotRow } from '@/extensions/SlotSurfaces';
import { ToolActions, ToolResult, type DrawnTool } from '@/extensions/ToolResult';
import { useContributions } from '@/state/extension-registry';

export function useExpandingCommands() {
    return useContributions((state) => state.slashCommands).map((command) => ({ name: command.name, hint: command.description, expand: command.expand }));
}

/* A tool call an extension draws. Every other stays the thread's own. */
export function renderToolResult(tool: DrawnTool, chatId?: string): ReactNode {
    const result = useContributions.getState().toolResults.find((each) => each.tools.includes(tool.name));

    return result === undefined ? null : <ToolResult component={result.component} tool={tool} chatId={chatId} />;
}

export function renderEmptyThread(chatId: string): ReactNode {
    return <SlotRow place="emptyThread" context={{ chat: { id: chatId } }} words />;
}

export function renderToolActions(tool: DrawnTool, chatId: string | undefined): ReactNode {
    return <ToolActions tool={tool} chatId={chatId} />;
}

export function renderMessageActions({ chatId, id, kind, text }: { chatId: string; id: string; kind: 'user' | 'assistant'; text: string }): ReactNode {
    return <SlotRow place="messageActions" context={{ chat: { id: chatId }, message: { id, kind, text } }} />;
}
