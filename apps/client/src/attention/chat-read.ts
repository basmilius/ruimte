import type { ChatState } from '@adecore/agents-react/state';
import type { ChatAttachResult, FromMachine } from '@ruimte/contracts';

/* Enough of a chat for its prompts: every item that came with the read, the requests from before its page among them. */
export function chatOf(result: FromMachine<ChatAttachResult>): ChatState {
    const byId = Object.fromEntries([...(result.pending ?? []), ...result.items].map((item) => [item.id, item]));
    return { info: result.info, items: byId, structure: byId, order: Object.keys(byId) };
}

/* Existing words only: the queue adds no model turn to summarize a finished turn. */
export function lastTextOf(chat: ChatState | undefined): string | null {
    for (const id of [...(chat?.order ?? [])].reverse()) {
        const item = chat?.items[id];
        const text = item?.kind === 'assistant' && !item.parentToolUseId ? item.text : item?.kind === 'note' && item.level === 'error' ? item.text : '';
        const trimmed = text.trim();

        if (trimmed) {
            return trimmed;
        }
    }

    return null;
}
