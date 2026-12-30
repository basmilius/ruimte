import { readableAssistantText } from '@adecore/agents/chat';
import { clipText, type ChatItem } from '@ruimte/contracts';

const LINE_MAX_CHARS = 300;

/* The first line that says something, without the signs of Markdown. Empty when there is none. */
function plainLine(text: string): string {
    for (const line of text.split('\n')) {
        if (/^\s*(?:```|~~~)/.test(line)) {
            continue;
        }

        const plain = line
            .replace(/^\s*(?:(?:#{1,6}|[-*+>]|\d+[.)])\s+)+/, '')
            .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
            .replace(/[*`]+/g, '')
            .trim();

        if (/[\p{L}\p{N}]/u.test(plain)) {
            return clipText(plain, LINE_MAX_CHARS);
        }
    }

    return '';
}

/* One line of what a chat last said itself, or of the error it stopped on. A subagent's words are not the chat's. */
export function lastLineOf(items: readonly ChatItem[]): string | undefined {
    for (const item of items.toReversed()) {
        const text =
            item.kind === 'assistant' && !item.parentToolUseId ? readableAssistantText(item) : item.kind === 'note' && item.level === 'error' ? item.text : '';
        const line = plainLine(text);

        if (line !== '') {
            return line;
        }
    }

    return undefined;
}
