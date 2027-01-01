import { describe, expect, test } from 'bun:test';
import { CHAT_PAYLOAD_INLINE_BYTES, ChatItemSchema, type ChatInfo, type ChatItem, type ChatToolItem } from '@ruimte/contracts';
import { leanChatEvent, leanItem } from './lean-events.ts';

const LINE = 'ok  the lexer reads one token at a time\n';
const LONG = LINE.repeat(500);

function call(change: Partial<ChatToolItem>): ChatToolItem {
    return {
        id: 'tool-1',
        kind: 'tool',
        createdAt: 1,
        turnId: 'turn-1',
        toolUseId: 'use-1',
        name: 'Bash',
        input: { command: 'bun test' },
        output: LONG,
        state: 'done',
        parentToolUseId: null,
        ...change
    } as ChatToolItem;
}

describe('leanItem', () => {
    test('cuts a long output to whole lines of its beginning and says how much there is', () => {
        const whole = call({});
        const lean = leanItem(whole) as ChatToolItem;

        expect(Buffer.byteLength(lean.output!)).toBeLessThanOrEqual(2048);
        expect(lean.output).toBe(LINE.repeat(lean.output!.length / LINE.length));
        expect(lean.outputRef?.bytes).toBe(Buffer.byteLength(LONG));
        expect(ChatItemSchema.safeParse(lean).success).toBe(true);
        // The thread the event came from keeps the whole, which `chat.toolOutput` answers from.
        expect(whole.output).toBe(LONG);
        expect(whole.outputRef).toBeUndefined();
    });

    test('counts bytes and never cuts inside a character', () => {
        const output = '🌍é'.repeat(3000);
        const lean = leanItem(call({ output })) as ChatToolItem;

        expect(output.startsWith(lean.output!)).toBe(true);
        expect(Buffer.from(lean.output!).toString()).toBe(lean.output!);
        expect(Buffer.byteLength(lean.output!)).toBeGreaterThan(2040);
        expect(lean.outputRef?.bytes).toBe(18_000);
    });

    test.each<[string, Partial<ChatToolItem>]>([
        ['one that fits', { output: 'x'.repeat(CHAT_PAYLOAD_INLINE_BYTES) }],
        ['one that still runs', { state: 'running' }],
        ['a workflow', { name: 'Workflow' }],
        ['an MCP tool as Claude Code names it', { name: 'mcp__ruimte__node_list' }],
        ['an MCP tool as Codex names it', { name: 'ruimte/node_list' }],
        ['an MCP tool as an ACP agent titles it', { name: 'Tool', input: { description: 'ruimte: node_list' } }],
        ['an MCP tool Copilot calls a read', { name: 'Read', input: { description: 'ruimte-node_list' } }],
        ["a command of Ruimte's own CLI", { input: { command: 'ruimte node list' } }],
        ['one that would show as nothing', { output: '\x1b[32m \x1b[0m\n'.repeat(400) + LONG }]
    ])('leaves %s whole', (_, change) => {
        const item = call(change);

        expect(leanItem(item)).toBe(item);
    });

    test('cuts a command that only mentions the folder ruimte', () => {
        expect(leanItem(call({ input: { command: 'cd ~/ruimte && bun test' } }))).toHaveProperty('outputRef');
    });

    test('keeps the name and the counts of every file of a large diff', () => {
        const files = [LINE, LONG, LINE].map((diff, i) => ({ path: `src/${i}.ts`, status: 'modified', added: 1, removed: 0, diff }));
        const turn = { id: 'turn-1', kind: 'turn', createdAt: 1, turnId: 'turn-1', state: 'done', checkpointDiff: { files, truncated: false } };
        const lean = leanItem(turn as unknown as ChatItem);

        expect(lean).toMatchObject({
            checkpointDiff: { files: [files[0]!, { ...files[1]!, diff: '' }, { ...files[2]!, diff: '' }] },
            checkpointDiffRef: { bytes: Buffer.byteLength(JSON.stringify({ files, truncated: false })) }
        });
    });
});

describe('leanChatEvent', () => {
    test('keeps the place of an event in its chat', () => {
        const event = { event: 'chat.event', payload: { chatId: 'chat-1', seq: 7, event: { type: 'item', item: call({}), historyIndex: 3 } } } as const;

        expect(leanChatEvent(event)).toMatchObject({
            payload: { chatId: 'chat-1', seq: 7, event: { type: 'item', historyIndex: 3, item: { outputRef: { bytes: LONG.length } } } }
        });
    });

    test('sends a delta as it came', () => {
        const event = { event: 'chat.event', payload: { chatId: 'chat-1', seq: 8, event: { type: 'delta', itemId: 'a', text: 'hi' } } } as const;

        expect(leanChatEvent(event)).toBe(event);
    });

    test('leaves the commands and skills out of a status, and the list a strict reader requires in', () => {
        const info = { chatId: 'chat-1', status: 'running', slashCommands: [{ name: 'compact' }], skills: [{ name: 'review' }] } as unknown as ChatInfo;
        const lean = leanChatEvent({ event: 'chat.status', payload: { chatId: 'chat-1', info } });

        expect(lean).toEqual({
            event: 'chat.status',
            payload: { chatId: 'chat-1', info: { chatId: 'chat-1', status: 'running', slashCommands: [] } as unknown as ChatInfo }
        });
    });
});
