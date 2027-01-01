import type { CommandName } from '@adecore/agents-react';
import {
    deriveTimelineRows,
    handbackReportOf,
    limitRowsOf,
    lookRunOf,
    questionCallsOf,
    sentMessageOf,
    stripAnsi,
    taskCallsOf,
    todoListOf,
    todosOf,
    toolLine
} from '@adecore/agents-react/chat';
import type { TimelineRow } from '@adecore/agents-react/chat';
import type { ChatFindField } from '@adecore/agents-react/chat/ui';
import type { ChatThreadItem } from '@adecore/agents-react/state';
import { compileFind, matchesIn, MATCH_LIMIT, type FindQuery } from '@adecore/editor-react/models';
import { RUIMTE_COMMAND_LOOKS, RUIMTE_TOOL_LOOKS } from '@/chat/ruimte-command-look';

/*
 * Find in a chat, over the thread's data and not its DOM: the timeline only draws the rows on screen,
 * and a folded turn or a closed tool call draws none of what it holds. A row marks each part it draws
 * with `data-find-field`, and the n-th match there is the n-th hit of that field.
 */

export interface ChatHit {
    itemId: string;
    field: ChatFindField;
    /* Which match of that field this is, from zero. */
    occurrence: number;
}

interface ChatSearch {
    hits: ChatHit[];
    invalid: boolean;
}

export const NOTHING: ChatSearch = { hits: [], invalid: false };

/* A sub-agent's own steps, and the agents it opened, belong to its row, which the thread keeps shut; they are its business. */
function isChild(item: ChatThreadItem): boolean {
    return (item.kind === 'tool' || item.kind === 'assistant' || item.kind === 'subagent') && Boolean(item.parentToolUseId);
}

/* The title a word of a call of Ruimte's own is drawn as, or null for one drawn as it was typed. */
type CallNames = (word: string, option: string | null) => CommandName | null;

/*
 * The line of a `ruimte-context` call or a tool of the MCP server as its row draws it: the detail, a named
 * word as its title with the id behind it, the way the frame holds both. Null for any other call.
 */
function contextCallLine(item: Extract<ChatThreadItem, { kind: 'tool' }>, nameOf: CallNames | undefined): string | null {
    const run = lookRunOf(item, RUIMTE_COMMAND_LOOKS, RUIMTE_TOOL_LOOKS);
    if (run === null) {
        return null;
    }
    let line = '';
    let at = 0;
    for (const word of run.words) {
        const named = nameOf?.(word.text, word.option) ?? null;
        if (named !== null) {
            line += `${run.detail.slice(at, word.start)}${named.name}${word.text}`;
            at = word.end;
        }
    }
    return line + run.detail.slice(at);
}

interface TextOptions {
    nameOf?: CallNames;
    /* Set for a thread that draws no tool lines. */
    hideTools?: boolean;
    /* The lines a card draws for its calls, by item id. */
    cardLines?: ReadonlyMap<string, string>;
    refusals?: Refusals;
}

interface FindableField {
    field: ChatFindField;
    text: string;
}

/* What a reader can find in a thread, item by item in its order. It depends on no query, so a caller keeps it between two letters. */
export type ChatText = readonly { itemId: string; fields: readonly FindableField[] }[];

/* The output of each tool call without its color codes. An item is replaced when it changes, so a thread that grew reads only what is new. */
export type PlainOutputs = WeakMap<ChatThreadItem, string>;

function plainOutput(item: Extract<ChatThreadItem, { kind: 'tool' }>, plain: PlainOutputs): string {
    let text = plain.get(item);

    if (text === undefined) {
        text = stripAnsi(item.output ?? '');
        plain.set(item, text);
    }

    return text;
}

const NO_LINES: ReadonlyMap<string, string> = new Map();

/* The steps of the one list each turn draws, by the call that began it. */
function todoTexts(items: readonly ChatThreadItem[]): ReadonlyMap<string, readonly string[]> {
    const texts = new Map<string, readonly string[]>();
    const turns = new Map<string | null, ChatThreadItem[]>();

    for (const item of items) {
        const turnItems = turns.get(item.turnId);

        if (turnItems === undefined) {
            turns.set(item.turnId, [item]);
        } else {
            turnItems.push(item);
        }
    }

    for (const turnItems of turns.values()) {
        const list = todoListOf(turnItems);

        if (list !== null) {
            texts.set(
                list.tool.id,
                list.todos.map((todo) => todo.text)
            );
        }
    }

    return texts;
}

/* What a reader can find in an item, part by part, in the order its row draws them. Parts of one field stand in elements of their own, and no match runs from one into the next. */
function findableFields(
    item: ChatThreadItem,
    todos: ReadonlyMap<string, readonly string[]>,
    { nameOf, hideTools = false, cardLines = NO_LINES }: TextOptions,
    plain: PlainOutputs
): FindableField[] {
    if (isChild(item)) {
        return [];
    }
    switch (item.kind) {
        case 'user':
        case 'assistant':
        case 'thinking':
            return [{ field: 'text', text: item.text }];
        case 'tool': {
            // The updates of a list are drawn as that one list, where it began and as the last one left it.
            if (todosOf(item) !== null) {
                return (todos.get(item.id) ?? []).map((text) => ({ field: 'output', text }));
            }
            const report = handbackReportOf(item);
            if (report !== null) {
                return [{ field: 'text', text: report }];
            }
            // A message the agent sent is drawn as said, whether or not the thread hides its tool lines.
            const sent = sentMessageOf(item, RUIMTE_COMMAND_LOOKS, RUIMTE_TOOL_LOOKS);
            if (sent !== null) {
                return [{ field: 'text', text: sent.text }];
            }
            // A thread that hides its tool lines draws none of this, so a hit here would lead nowhere.
            if (hideTools) {
                return [];
            }
            const cardLine = cardLines.get(item.id);

            if (cardLine !== undefined) {
                return [{ field: 'summary', text: cardLine }];
            }

            return [
                { field: 'summary', text: contextCallLine(item, nameOf) ?? toolLine(item.name, item.input) },
                { field: 'output', text: plainOutput(item, plain) }
            ];
        }
        case 'note': {
            // A message or what Ruimte told the agent is drawn as a bubble, which folds as a whole.
            if (item.message !== undefined) {
                return [{ field: 'text', text: item.message.text }];
            }
            if (item.said) {
                return [{ field: 'text', text: item.text }];
            }
            // A note shows its first line and folds the rest.
            const breakAt = item.text.indexOf('\n');
            return breakAt === -1
                ? [{ field: 'summary', text: item.text }]
                : [
                      { field: 'summary', text: item.text.slice(0, breakAt) },
                      { field: 'output', text: item.text.slice(breakAt + 1).trim() }
                  ];
        }
        case 'subagent':
            return [
                { field: 'summary', text: item.description || item.summary || item.subagentType || '' },
                { field: 'output', text: item.result ?? '' }
            ];
        default:
            return [];
    }
}

/* A request a limit refused, by the line that gathers it once every turn is open. */
interface Refusal {
    lineId: string;
    text: string;
}

/* What the gathered lines say for each item, null for one that only repeats another. It depends on the thread alone, so a caller keeps it between two queries. */
export type Refusals = ReadonlyMap<string, Refusal | null>;

export function refusalsOf(items: readonly ChatThreadItem[]): Refusals {
    const refusals = new Map<string, Refusal | null>();

    if (!items.some((item) => item.kind === 'note' && item.level === 'error')) {
        return refusals;
    }

    const rows = deriveTimelineRows([...items], {
        expandedGroups: new Set(),
        expandedTurns: new Set(items.flatMap((item) => (item.kind === 'turn' ? [item.id] : []))),
        expandedSubagents: new Set(),
        activeTurnId: null
    });

    for (const row of rows) {
        if (row.kind === 'limit') {
            for (const { id, text, itemIds } of row.failures) {
                itemIds.forEach((itemId) => refusals.set(itemId, itemId === id ? { lineId: row.id, text } : null));
            }
        }
    }

    return refusals;
}

/* `plain` is what earlier calls for the same thread already stripped, kept by the caller for as long as it searches. */
export function chatText(items: readonly ChatThreadItem[], options: TextOptions = {}, plain: PlainOutputs = new WeakMap()): ChatText {
    const asking = questionCallsOf(items);
    const delegated = taskCallsOf(items, RUIMTE_TOOL_LOOKS);
    const todos = todoTexts(items);
    const refusals = options.refusals ?? refusalsOf(items);

    return items.flatMap((item) => {
        const refusal = refusals.get(item.id);

        // The question itself stands in the thread, and so do the tasks a call opened, without a line for the call.
        if (asking.has(item.id) || delegated.has(item.id) || refusal === null) {
            return [];
        }

        const fields = refusal === undefined ? findableFields(item, todos, options, plain) : [{ field: 'output' as const, text: refusal.text }];

        return [{ itemId: item.id, fields: fields.filter(({ text }) => text !== '') }];
    });
}

export function searchChat(text: ChatText, query: FindQuery): ChatSearch {
    const compiled = compileFind(query);

    if (compiled.kind === 'empty') {
        return NOTHING;
    }

    if (compiled.kind === 'invalid') {
        return { hits: [], invalid: true };
    }

    const hits: ChatHit[] = [];

    for (const { itemId, fields } of text) {
        const counts = new Map<ChatFindField, number>();

        for (const { field, text: part } of fields) {
            const matches = matchesIn(part, compiled.pattern, MATCH_LIMIT - hits.length);
            const before = counts.get(field) ?? 0;

            for (let i = 0; i < matches.length; i++) {
                hits.push({ itemId, field, occurrence: before + i });
            }

            counts.set(field, before + matches.length);

            if (hits.length >= MATCH_LIMIT) {
                return { hits, invalid: false };
            }
        }
    }

    return { hits, invalid: false };
}

export function hitKey(hit: ChatHit): string {
    return `${hit.itemId}:${hit.field}:${hit.occurrence}`;
}

/* What stands between a hit and the screen: its row, a run of tool calls to open, or a turn to unfold. */
type HitPlace = { kind: 'row'; index: number } | { kind: 'group'; id: string } | { kind: 'turn'; turnId: string } | null;

interface RowIndex {
    /* The row an item is drawn in, or the run of tool calls it titles or is folded in. */
    rows: Map<string, number>;
    folds: Map<string, number>;
}

/* The rows a card holds between its calls. */
function rowsWithin(row: TimelineRow): readonly TimelineRow[] {
    return row.kind === 'work-card' ? (row.between ?? []).flatMap((entry) => entry.rows) : [];
}

/* The items a row draws or stands for. */
function itemsIn(row: TimelineRow): string[] {
    switch (row.kind) {
        case 'work-group':
            return [
                ...(row.thought === undefined ? [] : [row.thought.id]),
                // An open run draws each call as a row of its own.
                ...(row.expanded ? [] : row.tools.map((tool) => tool.id))
            ];
        case 'work-card':
            return [row.id, ...row.items.map((item) => item.id), ...rowsWithin(row).flatMap(itemsIn)];
        case 'work-live':
            return row.thought === undefined ? [row.id] : [row.id, row.thought.id];
        case 'turn-fold':
            return [];
        default:
            return [row.id];
    }
}

export function indexRows(rows: readonly TimelineRow[]): RowIndex {
    const byItem = new Map<string, number>();
    const folds = new Map<string, number>();

    rows.forEach((row, index) => {
        if (row.kind === 'turn-fold') {
            folds.set(row.turn.id, index);
        }

        itemsIn(row).forEach((itemId) => byItem.set(itemId, index));
    });

    for (const [itemId, rowId] of limitRowsOf(rows)) {
        const index = byItem.get(rowId);

        if (index !== undefined) {
            byItem.set(itemId, index);
        }
    }

    return { rows: byItem, folds };
}

/* The row a hit is shown at, as the thread stands; -1 for an item the thread draws nowhere. */
export function hitRow(index: RowIndex, item: ChatThreadItem | undefined): number {
    if (item === undefined) {
        return -1;
    }
    return index.rows.get(item.id) ?? (item.turnId === null ? undefined : index.folds.get(item.turnId)) ?? -1;
}

/* A hit with the row it is shown at, and what to mark there. */
export interface PlacedHit {
    hit: ChatHit;
    row: number;
    mark: ChatHit;
}

/*
 * The hits the thread as it stands shows, in its order. A request a limit refused is marked in the line that holds it
 * now, since a fold can hide what kept two lines apart. That line shows each text once, so a text counts once too.
 */
export function placeHits(
    hits: readonly ChatHit[],
    query: FindQuery,
    items: Readonly<Record<string, ChatThreadItem>>,
    rows: readonly TimelineRow[],
    index: RowIndex,
    refusals: Refusals
): PlacedHit[] {
    const compiled = compileFind(query);

    if (compiled.kind !== 'pattern') {
        return [];
    }

    const before = new Map<string, number>();
    const seen = new Set<string>();
    const placed: PlacedHit[] = [];

    /* How many matches the line has before the text of one of its requests. */
    const matchesBefore = (row: Extract<TimelineRow, { kind: 'limit' }>, text: string): number => {
        const key = `${row.id}:${text}`;
        let count = before.get(key);

        if (count === undefined) {
            const texts = [...new Set(row.failures.map((failure) => failure.text))];
            const start = texts.slice(0, texts.indexOf(text)).reduce((length, earlier) => length + earlier.length + 1, 0);
            count = matchesIn(texts.join('\n'), compiled.pattern, MATCH_LIMIT).filter((match) => match.start < start).length;
            before.set(key, count);
        }

        return count;
    };

    for (const hit of hits) {
        const at = hitRow(index, items[hit.itemId]);

        if (at === -1) {
            continue;
        }

        const row = rows[at]!;
        const refusal = refusals.get(hit.itemId);
        const failure = row.kind === 'limit' ? row.failures.find(({ id }) => id === hit.itemId) : undefined;
        let mark = hit;

        if (row.kind === 'limit' && failure !== undefined) {
            mark = { itemId: row.id, field: 'output', occurrence: matchesBefore(row, failure.text) + hit.occurrence };
        } else if (row.kind === 'note' && refusal) {
            // A run no item names the limit of yet stays the notes it came as.
            mark = { ...hit, field: 'summary' };
        }

        if (refusal || failure !== undefined) {
            const key = mark === hit && refusal ? `${refusal.lineId}:${refusal.text}:${hit.occurrence}` : hitKey(mark);

            if (seen.has(key)) {
                continue;
            }
            seen.add(key);
        }

        placed.push({ hit, row: at, mark });
    }

    return placed.sort((left, right) => left.row - right.row);
}

/* The hit that took the place of one whose item turned out to repeat a refused request, which a line says for both. */
export function gatheredHit(lost: ChatHit, placed: readonly PlacedHit[], rows: readonly TimelineRow[]): PlacedHit | undefined {
    return placed.find(({ hit, row: at }) => {
        const row = rows[at]!;

        return (
            row.kind === 'limit' &&
            hit.occurrence === lost.occurrence &&
            row.failures.some(({ id, itemIds }) => id === hit.itemId && itemIds.includes(lost.itemId))
        );
    });
}

export function placeOfHit(rows: readonly TimelineRow[], index: RowIndex, item: ChatThreadItem | undefined): HitPlace {
    if (item === undefined) {
        return null;
    }
    const own = index.rows.get(item.id);
    if (own !== undefined) {
        const drawn = rows[own]!;
        // An open card draws the rows it holds, and one of those may be closed itself.
        const row = drawn.kind === 'work-card' && drawn.expanded ? (rowsWithin(drawn).find((inner) => itemsIn(inner).includes(item.id)) ?? drawn) : drawn;

        // A closed run shows only the first sentence of its thought, so it opens for a match in that too.
        if ((row.kind === 'work-group' || row.kind === 'work-card') && !row.expanded) {
            return { kind: 'group', id: row.toggleId };
        }

        if (row.kind === 'todos' && !row.expanded) {
            return { kind: 'group', id: row.toggleId };
        }

        if (row.kind === 'limit' && !row.expanded) {
            return { kind: 'group', id: row.id };
        }

        return { kind: 'row', index: own };
    }
    return item.turnId !== null && index.folds.has(item.turnId) ? { kind: 'turn', turnId: item.turnId } : null;
}
