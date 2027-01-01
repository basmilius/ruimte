import { describe, expect, test } from 'bun:test';
import { deriveTimelineRows } from '@adecore/agents-react/chat';
import { EMPTY_FIND_QUERY, type FindQuery } from '@adecore/editor-react/models';
import { HOST_TASK_ORIGIN, taskRowId, type ChatItem, type ChatToolItem } from '@ruimte/contracts';
import i18next from 'i18next';
import { subagentItem } from '../../testing/chat-info';
import { cardLines } from './card-lines';
import { chatText, hitRow, indexRows, placeHits, placeOfHit, refusalsOf, searchChat, type PlainOutputs } from './search';

function tool(id: string, input: unknown, output: string, extra: Partial<ChatToolItem> = {}): ChatToolItem {
    return {
        id,
        kind: 'tool',
        createdAt: 1,
        turnId: 't1',
        toolUseId: id,
        name: 'Bash',
        input,
        output,
        state: 'done',
        parentToolUseId: null,
        ...extra
    };
}

const thread: ChatItem[] = [
    { id: 't1', kind: 'turn', createdAt: 1000, turnId: 't1', state: 'done', endedAt: 13_000, costUsd: 0 },
    { id: 'u1', kind: 'user', createdAt: 1000, turnId: 't1', text: 'Where does the Sidebar read its rows?' },
    tool('b1', { command: 'grep -rn sidebar src' }, 'src/sidebar-rows.ts\nsrc/shell/Sidebar.tsx'),
    tool('b2', { command: 'ls' }, 'sidebars.md'),
    { id: 'a1', kind: 'assistant', createdAt: 5000, turnId: 't1', text: 'The sidebar reads sidebar-rows.ts.', streaming: false }
];

function query(text: string, options: Partial<FindQuery> = {}): FindQuery {
    return { ...EMPTY_FIND_QUERY, text, ...options };
}

function keys(items: readonly ChatItem[], asked: FindQuery): string[] {
    return searchChat(chatText(items), asked).hits.map((hit) => `${hit.itemId}:${hit.field}:${hit.occurrence}`);
}

const WORDS = { computer: i18next.getFixedT('en', 'computer'), browser: i18next.getFixedT('en', 'browser-runs') };

describe('searchChat', () => {
    test('a thread that grew finds what is new, and reads the output of a call it knows once', () => {
        const read = { b1: 0, b2: 0 };
        const counted = (id: 'b1' | 'b2', output: string): ChatItem => {
            const item = tool(id, { command: 'ls' }, output);

            return Object.defineProperty(item, 'output', {
                enumerable: true,
                get: () => {
                    read[id] += 1;

                    return output;
                }
            });
        };
        const plain: PlainOutputs = new WeakMap();
        const first = counted('b1', '\u001b[32msidebar\u001b[0m-rows.ts');
        const options = { refusals: new Map() };
        const before = chatText([first], options, plain);
        const readOnce = read.b1;
        const after = chatText([first, counted('b2', 'side\u001b[1mbar\u001b[0m')], options, plain);

        expect(searchChat(before, query('sidebar-rows')).hits).toEqual([{ itemId: 'b1', field: 'output', occurrence: 0 }]);
        expect(searchChat(after, query('sidebar')).hits.map((hit) => hit.itemId)).toEqual(['b1', 'b2']);
        expect(read.b1 - readOnce).toBeLessThan(readOnce);
    });

    test('finds in messages, in the line of a tool call and in its output, in thread order', () => {
        expect(keys(thread, query('sidebar'))).toEqual(['u1:text:0', 'b1:summary:0', 'b1:output:0', 'b1:output:1', 'b2:output:0', 'a1:text:0', 'a1:text:1']);
    });

    test('a command is found by what ran, which is what its line shows, and not by its description', () => {
        const items = [tool('build', { command: 'bun run check', description: 'Checks the whole project' }, '')];
        expect(keys(items, query('bun run'))).toEqual(['build:summary:0']);
        expect(keys(items, query('whole project'))).toEqual([]);
    });

    test('a ruimte-context call is found by the titles its line draws and by the ids behind them', () => {
        const call = tool('c1', { command: 'ruimte-context browser go browser-3f2a9k1d --view main' }, '');
        const nameOf = (word: string, option: string | null) =>
            word === 'browser-3f2a9k1d' ? { name: 'Downloads' } : word === 'main' && option === '--view' ? { name: 'Feature: Views' } : null;
        expect(searchChat(chatText([call], { nameOf }), query('Downloads')).hits).toHaveLength(1);
        expect(searchChat(chatText([call], { nameOf }), query('3f2a9k1d')).hits).toHaveLength(1);
        expect(searchChat(chatText([call]), query('Downloads')).hits).toEqual([]);
    });

    test('a call of the MCP server is found by the titles its line draws, and a message it sent by its text', () => {
        const go = tool('m1', { id: 'browser-3f2a9k1d', url: 'https://example.com' }, '', { name: 'mcp__ruimte__browser_go' });
        const notify = tool('m2', { id: 'chat-b', text: 'The build is green' }, 'notified\tchat-b\tnow\td', { name: 'mcp__ruimte__notify' });
        const nameOf = (word: string) => (word === 'browser-3f2a9k1d' ? { name: 'Downloads' } : null);
        expect(searchChat(chatText([go], { nameOf }), query('Downloads')).hits).toEqual([{ itemId: 'm1', field: 'summary', occurrence: 0 }]);
        expect(searchChat(chatText([notify], { nameOf, hideTools: true }), query('green')).hits).toEqual([{ itemId: 'm2', field: 'text', occurrence: 0 }]);
    });

    test('an update of a to-do list is not found by what its tool answered, which the thread never draws', () => {
        const input = { todos: [{ content: 'Sort the rows', status: 'pending', activeForm: 'Sorting the rows' }] };
        const items = [tool('list', input, 'Todos have been modified', { name: 'TodoWrite' })];

        expect(keys(items, query('modified'))).toEqual([]);
        expect(keys([tool('other', {}, 'Todos have been modified')], query('modified'))).toEqual(['other:output:0']);
    });

    test('a to-do list is found once, where it began and as its last update left it', () => {
        const write = (id: string, ...steps: string[]) =>
            tool(id, { todos: steps.map((content) => ({ content, status: 'pending', activeForm: content })) }, '', { name: 'TodoWrite' });
        const items = [write('first', 'Sort the rows'), write('second', 'Sort the rows', 'Sort the columns')];

        expect(keys(items, query('sort'))).toEqual(['first:output:0', 'first:output:1']);
        expect(searchChat(chatText(items, { hideTools: true }), query('columns')).hits).toHaveLength(1);
        // Each step stands in an element of its own.
        expect(keys(items, query('rows[^x]*columns', { regex: true }))).toEqual([]);
    });

    test('the call that asked a question is not found beside the question', () => {
        const asks = tool('ask', { questions: [{ question: 'Which sidebar?' }] }, 'The left one', { name: 'AskUserQuestion' });
        const question = { id: 'question', kind: 'question', createdAt: 2, turnId: 't1', questions: [{ question: 'Which sidebar?' }] } as unknown as ChatItem;

        expect(keys([asks], query('left one'))).toEqual(['ask:output:0']);
        expect(keys([asks, question], query('left one'))).toEqual([]);
    });

    test('a call that opened a task is not found beside the row of that task', () => {
        const start = tool('start', { cli: 'claude', task: 'Sort the sidebar' }, 'chat-a\tchat\tmain\tclaude\tedge-1\ttask-1', {
            name: 'mcp__ruimte__agent_start'
        });
        const row: ChatItem = {
            ...subagentItem(taskRowId('task-1'), { description: 'Sort the sidebar', turnId: 't1', createdAt: 2 }),
            origin: HOST_TASK_ORIGIN
        };

        expect(keys([start, row], query('sidebar'))).toEqual([`${row.id}:summary:0`]);
        expect(keys([start], query('sidebar'))).toEqual(['start:summary:0']);
    });

    test('a call in a card is found by the line the card draws', () => {
        const calls = [
            tool('look', { app: 'Mail' }, 'app\tMail\tcom.apple.mail\t812\ntree\t[4] Button "New Message" (10,10 20x20)', {
                name: 'mcp__ruimte__computer_state'
            }),
            tool('click', { action: 'click', app: 'Mail', element: 4 }, 'done\tclick\tMail', { name: 'mcp__ruimte__computer_act' })
        ];
        const lines = cardLines(calls, WORDS);

        expect(searchChat(chatText(calls, { cardLines: lines }), query('Clicked New Message')).hits).toEqual([
            { itemId: 'click', field: 'summary', occurrence: 0 }
        ]);
        expect(searchChat(chatText(calls, { cardLines: lines }), query('com.apple.mail')).hits).toEqual([]);
    });

    test('a run in a browser is found by the lines its card draws, never by what the agent typed', () => {
        const steps = [
            { do: 'fill', label: 'Password', value: 'hunter-seven' },
            { do: 'click', role: 'button', name: 'Sign in' }
        ];
        const calls = [
            tool(
                'run',
                { url: 'http://localhost:3000/login?token=secret', steps },
                'session\ts1\thttp://localhost:3000/login\npage\tchrome\tdone\t2/2\tWelcome',
                {
                    name: 'mcp__ruimte__browser_run'
                }
            )
        ];
        const lines = cardLines(calls, WORDS);

        expect(searchChat(chatText(calls, { cardLines: lines }), query('Clicked "Sign in"')).hits).toEqual([
            { itemId: 'run', field: 'summary', occurrence: 0 }
        ]);
        expect(searchChat(chatText(calls, { cardLines: lines }), query('hunter-seven')).hits).toEqual([]);
        expect(searchChat(chatText(calls, { cardLines: lines }), query('token')).hits).toEqual([]);
    });

    test('a call after a to-do list is read without the window from before it, as the second card draws it', () => {
        const calls = [
            tool('look', { app: 'Mail' }, 'app\tMail\tcom.apple.mail\t812\ntree\t[4] Button "New Message" (10,10 20x20)', {
                name: 'mcp__ruimte__computer_state'
            }),
            tool('list', { todos: [{ content: 'Write it', status: 'pending', activeForm: 'Writing it' }] }, '', { name: 'TodoWrite' }),
            tool('click', { action: 'click', app: 'Mail', element: 4 }, 'done\tclick\tMail', { name: 'mcp__ruimte__computer_act' })
        ];

        expect(cardLines(calls, WORDS).get('click')).not.toContain('New Message');
    });

    test('a call in a card is not found by a title the agent typed in an earlier card', () => {
        const calls = [
            tool('type', { action: 'type', app: 'Mail', element: 1, text: 'Garden budget' }, 'done\ttype\tMail', { name: 'mcp__ruimte__computer_act' }),
            { id: 'next', kind: 'user', createdAt: 2, turnId: 't1', text: 'Go on' } as ChatItem,
            tool('list', { app: 'Mail' }, 'done\tmenu\tMail\nmenu\t  [7] Garden budget', { name: 'mcp__ruimte__computer_menu' }),
            tool('pick', { app: 'Mail', item: ['7'] }, 'done\tmenu\tMail\ndetail\tmenu\tWindow > Garden budget', { name: 'mcp__ruimte__computer_menu' })
        ];

        expect(searchChat(chatText(calls, { cardLines: cardLines(calls, WORDS) }), query('Garden budget')).hits).toEqual([]);
    });

    test('a note drawn as a bubble is found in the words the bubble shows', () => {
        const notes: ChatItem[] = [
            {
                id: 'fork',
                kind: 'note',
                createdAt: 1,
                turnId: null,
                level: 'info',
                text: 'Forked from Lexer after turn 2',
                message: { from: 'chat-lead', title: 'Lexer', text: 'Forked after turn 2' }
            },
            { id: 'said', kind: 'note', createdAt: 2, turnId: 't2', level: 'info', text: 'Ruimte: you take over\nFolder: here', said: true }
        ];
        expect(keys(notes, query('Lexer'))).toEqual([]);
        expect(keys(notes, query('Forked'))).toEqual(['fork:text:0']);
        expect(keys(notes, query('Folder'))).toEqual(['said:text:0']);
    });

    test('a thread that hides its tool lines finds only what it draws', () => {
        expect(searchChat(chatText(thread, { hideTools: true }), query('sidebar')).hits.map((hit) => hit.itemId)).toEqual(['u1', 'a1', 'a1']);
    });

    test('ignores case unless asked to match it', () => {
        expect(keys(thread, query('Sidebar', { caseSensitive: true }))).toEqual(['u1:text:0', 'b1:output:0']);
    });

    test('finds visible output across color boundaries and skips terminal control contents', () => {
        const items = [tool('colored', {}, '\x1b[32mPA\x1b[1mSS\x1b[0m\n\x1b[31mPASS\x1b[0m\x1b]0;hidden title\x07')];
        expect(keys(items, query('PASS'))).toEqual(['colored:output:0', 'colored:output:1']);
        expect(keys(items, query('32m'))).toEqual([]);
        expect(keys(items, query('hidden title'))).toEqual([]);
    });

    test('a whole word stops at letters and digits, not at a dash or a dot', () => {
        expect(keys(thread, query('sidebar', { wholeWord: true }))).toEqual([
            'u1:text:0',
            'b1:summary:0',
            'b1:output:0',
            'b1:output:1',
            'a1:text:0',
            'a1:text:1'
        ]);
        expect(keys(thread, query('rows', { wholeWord: true }))).toEqual(['u1:text:0', 'b1:output:0', 'a1:text:0']);
    });

    test('a regular expression is read as one, and an invalid one says so and finds nothing', () => {
        expect(keys(thread, query('sidebar(-rows)?\\.ts', { regex: true }))).toEqual(['b1:output:0', 'b1:output:1', 'a1:text:0']);
        expect(keys(thread, query('sidebar(-rows)?'))).toEqual([]);
        expect(searchChat(chatText(thread), query('sidebar(', { regex: true }))).toEqual({ hits: [], invalid: true });
        expect(searchChat(chatText(thread), query('sidebar('))).toEqual({ hits: [], invalid: false });
    });

    test('an empty query finds nothing and is not invalid', () => {
        expect(searchChat(chatText(thread), query(''))).toEqual({ hits: [], invalid: false });
    });

    test("a sub-agent's own steps stay out, its row and its report do not", () => {
        const items: ChatItem[] = [
            tool('c1', { command: 'grep sidebar' }, 'sidebar', { parentToolUseId: 'agent-1' }),
            {
                id: 's1',
                kind: 'subagent',
                createdAt: 1,
                turnId: 't1',
                toolUseId: 'agent-1',
                description: 'Map the sidebar',
                subagentType: null,
                prompt: null,
                background: false,
                status: 'done',
                startedAt: 1,
                finishedAt: 2,
                summary: null,
                result: 'The sidebar is one hook.',
                usage: null,
                lastTool: null,
                itemsTruncated: false
            } as ChatItem
        ];
        expect(keys(items, query('sidebar'))).toEqual(['s1:summary:0', 's1:output:0']);
    });
});

describe('where a hit is shown', () => {
    test('a hit in a folded turn opens the turn, then the run of tool calls, then lands on its row', () => {
        const options = { expandedGroups: new Set<string>(), expandedTurns: new Set<string>(), expandedSubagents: new Set<string>(), activeTurnId: null };
        const b1 = thread.find((item) => item.id === 'b1');

        const folded = deriveTimelineRows(thread, options);
        expect(placeOfHit(folded, indexRows(folded), b1)).toEqual({ kind: 'turn', turnId: 't1' });
        expect(hitRow(indexRows(folded), b1)).toBe(1);

        const unfolded = deriveTimelineRows(thread, { ...options, expandedTurns: new Set(['t1']) });
        const group = placeOfHit(unfolded, indexRows(unfolded), b1);
        expect(group).toEqual({ kind: 'group', id: 'group-b1' });

        const open = deriveTimelineRows(thread, { ...options, expandedTurns: new Set(['t1']), expandedGroups: new Set(['group-b1']) });
        const place = placeOfHit(open, indexRows(open), b1);
        expect(place).toEqual({ kind: 'row', index: open.findIndex((row) => row.id === 'b1') });
    });

    test('a hit in the thought that titles a run opens the run, then lands on its line', () => {
        const thought: ChatItem = {
            id: 'think',
            kind: 'thinking',
            createdAt: 1,
            turnId: 't1',
            text: 'Read the rows first. The sidebar sorts them.',
            streaming: false,
            endedAt: 2
        };
        const items = [thread[0]!, thread[1]!, thought, thread[2]!, thread[3]!, thread[4]!];
        const options = { expandedGroups: new Set<string>(), expandedTurns: new Set(['t1']), expandedSubagents: new Set<string>(), activeTurnId: null };

        const closed = deriveTimelineRows(items, options);
        expect(placeOfHit(closed, indexRows(closed), thought)).toEqual({ kind: 'group', id: 'group-b1' });

        const open = deriveTimelineRows(items, { ...options, expandedGroups: new Set(['group-b1']) });
        expect(placeOfHit(open, indexRows(open), thought)).toEqual({ kind: 'row', index: open.findIndex((row) => row.kind === 'work-group') });
    });

    test('a hit in a closed to-do list opens it, then lands on it', () => {
        const list = tool('list', { todos: [{ content: 'Sort the rows', status: 'completed', activeForm: 'Sorting' }] }, '', { name: 'TodoWrite' });
        const items = [thread[0]!, thread[1]!, list, thread[4]!];
        const options = { expandedGroups: new Set<string>(), expandedTurns: new Set(['t1']), expandedSubagents: new Set<string>(), activeTurnId: null };

        const closed = deriveTimelineRows(items, options);
        const place = placeOfHit(closed, indexRows(closed), list);
        expect(place).toMatchObject({ kind: 'group' });

        const open = deriveTimelineRows(items, { ...options, expandedGroups: new Set([(place as { id: string }).id]) });
        expect(placeOfHit(open, indexRows(open), list)).toEqual({ kind: 'row', index: open.findIndex((row) => row.kind === 'todos') });
    });

    test('a hit in a card of calls opens the card, then lands on it', () => {
        const calls = [tool('m1', {}, 'sidebar', { name: 'mcp__orbit__state' }), tool('m2', {}, 'sidebar', { name: 'mcp__orbit__act' })];
        const options = {
            expandedGroups: new Set<string>(),
            expandedTurns: new Set(['t1']),
            expandedSubagents: new Set<string>(),
            activeTurnId: null,
            toolLooks: [{ server: 'orbit', Mark: () => null, describe: (name: string) => ({ label: name }), runCard: { takes: () => true, Card: () => null } }]
        };

        const closed = deriveTimelineRows(calls, options);
        expect(placeOfHit(closed, indexRows(closed), calls[1])).toEqual({ kind: 'group', id: 'card-m1' });

        const open = deriveTimelineRows(calls, { ...options, expandedGroups: new Set(['card-m1']) });
        expect(placeOfHit(open, indexRows(open), calls[1])).toEqual({ kind: 'row', index: 0 });
    });

    test('a hit in a command a card went on over opens the card, then the run of commands in it', () => {
        const calls = [
            tool('m1', {}, 'sidebar', { name: 'mcp__orbit__state' }),
            tool('b1', { command: 'ls' }, 'sidebar'),
            tool('b2', { command: 'pwd' }, 'sidebar'),
            tool('m2', {}, 'sidebar', { name: 'mcp__orbit__act' })
        ];
        const card = { takes: () => true, gathers: true, Card: () => null };
        const toolLooks = [{ server: 'orbit', Mark: () => null, describe: (name: string) => ({ label: name }), runCard: card }];
        const rowsWith = (...open: string[]) =>
            deriveTimelineRows(calls, {
                expandedGroups: new Set(open),
                expandedTurns: new Set(['t1']),
                expandedSubagents: new Set(),
                activeTurnId: null,
                toolLooks
            });
        const placeWith = (...open: string[]) => {
            const rows = rowsWith(...open);

            return placeOfHit(rows, indexRows(rows), calls[2]);
        };

        expect(rowsWith().map((row) => row.kind)).toEqual(['work-card']);
        expect(placeWith()).toEqual({ kind: 'group', id: 'card-m1' });
        expect(placeWith('card-m1')).toEqual({ kind: 'group', id: 'group-b1' });
        expect(placeWith('card-m1', 'group-b1')).toEqual({ kind: 'row', index: 0 });
    });

    /* What is marked for each hit in the thread with these turns open. */
    function marks(items: readonly ChatItem[], asked: FindQuery, expandedTurns: readonly string[] = []): string[] {
        const rows = deriveTimelineRows([...items], {
            expandedGroups: new Set(),
            expandedTurns: new Set(expandedTurns),
            expandedSubagents: new Set(),
            activeTurnId: null
        });
        const byId = Object.fromEntries(items.map((item) => [item.id, item]));

        return placeHits(searchChat(chatText(items), asked).hits, asked, byId, rows, indexRows(rows), refusalsOf(items)).map(
            ({ mark }) => `${mark.itemId}:${mark.field}:${mark.occurrence}`
        );
    }

    test('a request a limit refused is found in the text its line shows, once per text and never in what the line leaves out', () => {
        const limit = { kind: 'usage' as const };
        const refused = (id: string, text: string, extra: Partial<Extract<ChatItem, { kind: 'note' }>> = {}): ChatItem => ({
            id,
            kind: 'note',
            createdAt: 14_000,
            turnId: null,
            level: 'error',
            text,
            limit,
            ...extra
        });
        const agents = [refused('n1', 'The request failed: rate limit'), refused('n2', 'The request failed: rate limit'), refused('n3', 'Out of limit')];
        expect(marks(agents, query('limit'))).toEqual(['limit-n1:output:0', 'limit-n1:output:1']);

        // A turn the limit stopped says it three times, and the line shows only the error it ended with.
        const reset = "You've hit your limit, resets at noon";
        const stopped: ChatItem[] = [
            { id: 't2', kind: 'turn', createdAt: 14_000, turnId: 't2', state: 'error', endedAt: 15_000, costUsd: 0, limit },
            { id: 'a2', kind: 'assistant', createdAt: 14_100, turnId: 't2', text: reset, streaming: false },
            refused('n4', 'The request failed: rate limit', { turnId: 't2' }),
            refused('n5', reset, { turnId: 't2' })
        ];
        expect(marks(stopped, query('request failed'))).toEqual([]);
        expect(marks(stopped, query('noon'))).toEqual(['limit-n4:output:0']);
    });

    test('a request a limit refused in a folded turn unfolds that turn first', () => {
        const refused = (id: string): ChatItem => ({
            id,
            kind: 'note',
            createdAt: 2000,
            turnId: 't1',
            level: 'error',
            text: 'The request failed: rate limit',
            limit: { kind: 'usage' }
        });
        const items: ChatItem[] = [...thread.slice(0, 2), refused('n1'), refused('n2'), thread.at(-1)!];
        const first = items.find((item) => item.id === searchChat(chatText(items), query('rate limit')).hits[0]?.itemId);
        // One text of one line, so it counts once, also before the turn opens.
        expect(marks(items, query('rate limit'))).toHaveLength(1);
        expect(marks(items, query('rate limit'), ['t1'])).toEqual(['limit-n1:output:0']);
        const options = { expandedGroups: new Set<string>(), expandedTurns: new Set<string>(), expandedSubagents: new Set<string>(), activeTurnId: null };

        const folded = deriveTimelineRows(items, options);
        expect(placeOfHit(folded, indexRows(folded), first)).toEqual({ kind: 'turn', turnId: 't1' });

        const unfolded = deriveTimelineRows(items, { ...options, expandedTurns: new Set(['t1']) });
        expect(placeOfHit(unfolded, indexRows(unfolded), first)).toEqual({ kind: 'group', id: 'limit-n1' });
    });

    test('a hit in a request a limit refused opens the line it is gathered on, then lands there', () => {
        const limit = { kind: 'usage' as const };
        const refused = (id: string): ChatItem => ({
            id,
            kind: 'note',
            createdAt: 14_000,
            turnId: null,
            level: 'error',
            text: 'The request failed: rate limit',
            limit
        });
        const items = [...thread, refused('n1'), refused('n2')];
        const options = { expandedGroups: new Set<string>(), expandedTurns: new Set<string>(), expandedSubagents: new Set<string>(), activeTurnId: null };

        const closed = deriveTimelineRows(items, options);
        const line = closed.findIndex((row) => row.kind === 'limit');
        const place = placeOfHit(closed, indexRows(closed), items.at(-1));
        expect(hitRow(indexRows(closed), items.at(-1))).toBe(line);
        expect(place).toEqual({ kind: 'group', id: closed[line]!.id });

        const open = deriveTimelineRows(items, { ...options, expandedGroups: new Set([(place as { id: string }).id]) });
        expect(placeOfHit(open, indexRows(open), items.at(-1))).toEqual({ kind: 'row', index: line });
    });
});
