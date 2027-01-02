import { readableAssistantText } from '@adecore/agents/chat';
import { clipText, type ChatItem } from '@ruimte/contracts';

const LINE_MAX_CHARS = 300;

// A rule, the line under a heading or the one under the head of a table.
const DRAWN_LINE = /^[\s|:=_*-]*$/;

/* What Markdown draws of a line. A code span keeps its characters, so `*.svg` stays what it is. */
function plainText(line: string): string {
    const spans: string[] = [];

    return line
        .replace(/^\s*(?:(?:#{1,6}|[-*+>]|\d+[.)])\s+)+/, '')
        .replace(/(`+)(.+?)\1/g, (_span, _ticks, code: string) => `\0${spans.push(code.trim()) - 1}\0`)
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\*\*(?=\S)(.*?\S)\*\*/g, '$1')
        .replace(/(?<![\p{L}\p{N}_])__(?=\S)(.*?\S)__(?![\p{L}\p{N}_])/gu, '$1')
        .replace(/\*(?=\S)([^*]*\S)\*/g, '$1')
        .replace(/(?<![\p{L}\p{N}_])_(?=\S)([^_]*\S)_(?![\p{L}\p{N}_])/gu, '$1')
        .replace(/\0(\d+)\0/g, (_held, index) => spans[Number(index)]!)
        .trim();
}

/* The first line that says something, without the signs of Markdown. Empty when there is none. */
function plainLine(text: string): string {
    let inCode = false;

    for (const line of text.split('\n')) {
        if (/^\s*(?:```|~~~)/.test(line)) {
            inCode = !inCode;
            continue;
        }

        if (DRAWN_LINE.test(line)) {
            continue;
        }

        const plain = inCode ? line.trim() : plainText(line);

        if (plain !== '') {
            return clipText(plain, LINE_MAX_CHARS);
        }
    }

    return '';
}

/* One line of what a chat last said itself, or of the error it stopped on. A subagent's words are not the chat's. */
export function lastLineOf(items: readonly ChatItem[]): string | undefined {
    for (const item of items.toReversed()) {
        const own = (item.kind === 'assistant' || (item.kind === 'note' && item.level === 'error')) && !item.parentToolUseId;
        const text = !own ? '' : item.kind === 'assistant' ? readableAssistantText(item) : item.text;
        const line = plainLine(text);

        if (line !== '') {
            return line;
        }
    }

    return undefined;
}
