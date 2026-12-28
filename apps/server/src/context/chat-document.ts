import { readableAssistantText } from '@adecore/agents/chat';
import type { ChatItem } from '@ruimte/contracts';

/* What a row of a tool call shows is one line out of its input; this keeps a file a call wrote from riding along whole. */
const INPUT_VALUE_MAX = 500;

/* The string values of a call's input, each cut short: the one line of its row is picked from them (`toolSummary`). */
function rowInput(input: unknown): Record<string, string> | null {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
        return null;
    }

    const values = Object.entries(input).flatMap(([key, value]) => (typeof value === 'string' ? [[key, value.slice(0, INPUT_VALUE_MAX)]] : []));

    return Object.fromEntries(values);
}

function documentItem(item: ChatItem): ChatItem | null {
    const base = { id: item.id, createdAt: item.createdAt, turnId: item.turnId };

    switch (item.kind) {
        case 'user':
            return {
                ...base,
                kind: 'user',
                text: item.text,
                ...(item.uiChoice === undefined ? {} : { uiChoice: item.uiChoice }),
                // Named and never shown, so where one lies on this machine stays here.
                ...(item.attachments === undefined ? {} : { attachments: item.attachments.map((attachment) => ({ ...attachment, path: '' })) })
            };
        case 'assistant':
            return item.text.trim() === '' ? null : { ...base, kind: 'assistant', text: readableAssistantText(item), streaming: false };
        case 'tool':
            return {
                ...base,
                kind: 'tool',
                toolUseId: item.toolUseId,
                name: item.name,
                input: rowInput(item.input),
                output: null,
                state: item.state,
                parentToolUseId: null
            };
        case 'subagent':
            return { ...item, prompt: null, summary: null, result: null };
        case 'question':
        case 'note':
            return item;
        default:
            return null;
    }
}

/*
 * The items of a chat's own thread an export draws, with only what their rows show: a subagent's own work, thinking,
 * approvals and the turn marks stay out, and so does every tool's output.
 */
export function chatDocumentItems(items: readonly ChatItem[]): ChatItem[] {
    return items.flatMap((item) => {
        if ('parentToolUseId' in item && typeof item.parentToolUseId === 'string' && item.parentToolUseId !== '') {
            return [];
        }

        return documentItem(item) ?? [];
    });
}
