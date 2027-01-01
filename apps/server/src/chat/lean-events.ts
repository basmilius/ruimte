import { createHash } from 'node:crypto';
import { isRecord } from '@adecore/utils/record';
import { isHighSurrogate } from '@adecore/utils/text';
import {
    CHAT_PAYLOAD_INLINE_BYTES,
    type ChatAttachResult,
    type ChatCheckpointDiff,
    type ChatEvent,
    type ChatHistoryResult,
    type ChatInfo,
    type ChatItem,
    type ChatPayloadRef,
    type ChatToolItem
} from '@ruimte/contracts';
import type { SessionEvent } from '../wire.ts';

// As much as `@adecore/agents` keeps of a payload it stores apart, so a row reads the same live and after a reload.
const PREVIEW_BYTES = 2 * 1024;

// The row an ACP agent's call of an unknown kind gets, MCP calls among them.
const ACP_TOOL_ROW = 'Tool';

const RUIMTE_COMMAND = /\bruimte(?:-\w+)?["']?\s+\w/;

// Items and events never change in place, and every client of a chat is sent the same ones.
const leanItems = new WeakMap<ChatItem, ChatItem>();
const leanEvents = new WeakMap<ChatEvent, ChatEvent>();

function pastInline(text: string): boolean {
    // A UTF-16 unit is at most three bytes, so a short text is never measured.
    return text.length * 3 > CHAT_PAYLOAD_INLINE_BYTES && Buffer.byteLength(text) > CHAT_PAYLOAD_INLINE_BYTES;
}

function refOf(text: string): ChatPayloadRef {
    return { id: createHash('sha256').update(text).digest('hex'), bytes: Buffer.byteLength(text) };
}

/* The beginning of a text in at most `PREVIEW_BYTES`, whole characters only, and whole lines when that keeps at least half. */
function beginningOf(text: string): string {
    let bytes = 0;
    let end = 0;

    while (end < text.length) {
        const units = isHighSurrogate(text.charCodeAt(end)) ? 2 : 1;
        bytes += Buffer.byteLength(text.slice(end, end + units));

        if (bytes > PREVIEW_BYTES) {
            break;
        }

        end += units;
    }

    const beginning = text.slice(0, end);
    const lineEnd = beginning.lastIndexOf('\n');

    return lineEnd >= beginning.length / 2 ? beginning.slice(0, lineEnd + 1) : beginning;
}

/*
 * Whether a client draws this call from its whole output: an MCP tool, by any of the names an agent gives one, a
 * command of Ruimte's own CLI and a workflow. A card cannot be drawn from half an answer.
 */
function drawnFromOutput({ name, input }: ChatToolItem): boolean {
    if (name === 'Workflow' || name === ACP_TOOL_ROW || name.includes('__') || name.includes('/')) {
        return true;
    }

    const args = isRecord(input) ? input : {};

    if (name === 'Read') {
        return args.file_path === undefined;
    }

    return typeof args.command === 'string' && RUIMTE_COMMAND.test(args.command);
}

function leanTool(tool: ChatToolItem): ChatToolItem {
    const { output } = tool;
    const settled = tool.state === 'done' || tool.state === 'error';

    if (!settled || output === null || tool.outputRef !== undefined || !pastInline(output) || drawnFromOutput(tool)) {
        return tool;
    }

    const beginning = beginningOf(output);

    // A client shows no output where it finds only whitespace and terminal colors, and then has nothing to ask the rest from.
    return Bun.stripANSI(beginning).trim() === '' ? tool : { ...tool, output: beginning, outputRef: refOf(output) };
}

/* Every file stays named with its counts; the diffs that do not fit are empty. */
function leanDiff(diff: ChatCheckpointDiff): ChatCheckpointDiff {
    let left = PREVIEW_BYTES;

    const files = diff.files.map((file) => {
        left -= Buffer.byteLength(file.diff);

        return left >= 0 ? file : { ...file, diff: '' };
    });

    return { ...diff, files };
}

function cutItem(item: ChatItem): ChatItem {
    if (item.kind === 'tool') {
        return leanTool(item);
    }

    if (item.kind !== 'turn' || !item.checkpointDiff || item.checkpointDiffRef !== undefined) {
        return item;
    }

    const json = JSON.stringify(item.checkpointDiff);

    return pastInline(json) ? { ...item, checkpointDiff: leanDiff(item.checkpointDiff), checkpointDiffRef: refOf(json) } : item;
}

/*
 * An item as a client that announced `LEAN_CHATS_FEATURE` gets it: an output or a diff past the inline limit
 * as its beginning, with the reference that has the client ask `chat.toolOutput` or `chat.turnDiff` for the
 * rest. The thread keeps the whole, so both answer before the chat is written to disk as well.
 */
export function leanItem(item: ChatItem): ChatItem {
    let lean = leanItems.get(item);

    if (lean === undefined) {
        lean = cutItem(item);
        leanItems.set(item, lean);
    }

    return lean;
}

function cutEvent(event: ChatEvent): ChatEvent {
    if (event.type === 'item') {
        const item = leanItem(event.item);

        return item === event.item ? event : { ...event, item };
    }

    return event.type === 'reset' ? { ...event, items: event.items.map(leanItem) } : event;
}

function leanEvent(event: ChatEvent): ChatEvent {
    let lean = leanEvents.get(event);

    if (lean === undefined) {
        lean = cutEvent(event);
        leanEvents.set(event, lean);
    }

    return lean;
}

/* A status says what a chat is doing; its commands come with the attach, as `chat.list` with `omitCommands` leaves them out. */
function leanInfo({ skills: _skills, ...info }: ChatInfo): ChatInfo {
    return { ...info, slashCommands: [] };
}

/* What a chat tells its clients, for a client that announced `LEAN_CHATS_FEATURE`. */
export function leanChatEvent(event: SessionEvent): SessionEvent {
    if (event.event === 'chat.event') {
        const lean = leanEvent(event.payload.event);

        return lean === event.payload.event ? event : { ...event, payload: { ...event.payload, event: lean } };
    }

    return event.event === 'chat.status' ? { ...event, payload: { ...event.payload, info: leanInfo(event.payload.info) } } : event;
}

export function leanAttach(result: ChatAttachResult): ChatAttachResult {
    return {
        ...result,
        items: result.items.map(leanItem),
        ...(result.pending && { pending: result.pending.map(leanItem) }),
        ...(result.events && { events: result.events.map(leanEvent) })
    };
}

export function leanHistory(result: ChatHistoryResult): ChatHistoryResult {
    return { ...result, items: result.items.map(leanItem) };
}
