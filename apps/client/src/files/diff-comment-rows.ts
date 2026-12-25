import type { DiffSourceSide } from '@adecore/editor-react';
import { diffDisplay, diffSplit, type DiffDisplay, type DiffDocument, type DiffSplitRow } from '@adecore/merge';

/* How many lines a person unfolded of each gap, by the gap's id. */
export type Unfolded = ReadonlyMap<number, number>;

/* What a pane of a diff draws: one side of a split diff, or both in one text without a side. */
export interface PaneText {
    readonly side?: DiffSourceSide;
    readonly lines: readonly string[];
}

/* The lines of a file a comment is about, as they read when it was written. */
export interface CommentedLines {
    readonly side: DiffSourceSide;
    /* One-based and inclusive, in the file as `side` has it. */
    readonly startLine: number;
    readonly endLine: number;
    readonly lines: readonly string[];
    /* The same stretch as a patch, when it takes in lines of both sides. */
    readonly patch?: readonly string[];
}

const SIGNS = { context: ' ', pair: ' ', delete: '-', insert: '+' } as const;

export function paneDisplay(document: DiffDocument, unfolded: Unfolded, side: DiffSourceSide | undefined): DiffDisplay {
    return side === undefined ? diffDisplay(document, unfolded) : diffSplit(document, unfolded)[side];
}

function sameLines(left: readonly string[], right: readonly string[]): boolean {
    return left.length === right.length && left.every((line, i) => line === right[i]);
}

function sharedStart(left: readonly string[], right: readonly string[]): number {
    const end = Math.min(left.length, right.length);
    let shared = 0;

    while (shared < end && left[shared] === right[shared]) {
        shared++;
    }

    return shared;
}

/*
 * Which gaps stand unfolded, read back from the text of the panes, since a diff does not say what a person
 * unfolded. It opens one gap at a time, so the lines that came in since `known` belong to a single gap. Null
 * while the panes draw something else than this document.
 */
export function unfoldedIn(document: DiffDocument, known: Unfolded, panes: readonly PaneText[]): Unfolded | null {
    const fits = (unfolded: Unfolded): boolean => panes.every((pane) => sameLines(paneDisplay(document, unfolded, pane.side).lines, pane.lines));

    if (fits(known)) {
        return known;
    }

    const first = panes[0];

    if (first === undefined) {
        return null;
    }

    const before = paneDisplay(document, known, first.side);
    const added = first.lines.length - before.lines.length;

    if (added <= 0) {
        return null;
    }

    const shared = sharedStart(before.lines, first.lines);

    for (const gap of before.gaps) {
        if (!gap.row.unfoldable || gap.before > shared) {
            continue;
        }

        const amount = known.get(gap.row.id) ?? 0;

        // A gap between two hunks opens from both ends, so it takes in twice the amount until nothing of it is left.
        for (const next of [amount + added / 2, amount + added]) {
            const unfolded = new Map(known).set(gap.row.id, next);

            if (Number.isInteger(next) && fits(unfolded)) {
                return unfolded;
            }
        }
    }

    return null;
}

/* The display lines `from` to `to`, zero-based and inclusive, as what a comment on them is about. */
export function commentedLines(display: DiffDisplay, from: number, to: number): CommentedLines | null {
    const rows = display.rows.slice(from, to + 1).map((row, i) => ({ row, text: display.lines[from + i]! }));
    const side = rows.some(({ row }) => row.new !== undefined) ? 'new' : 'old';
    const own = rows.filter(({ row }) => row[side] !== undefined);
    const start = own[0]?.row[side];
    const end = own.at(-1)?.row[side];

    if (start === undefined || end === undefined) {
        return null;
    }

    return {
        side,
        startLine: start.number,
        endLine: end.number,
        lines: own.map(({ text }) => text),
        ...(own.length === rows.length ? {} : { patch: rows.map(({ row, text }) => `${SIGNS[row.change]}${text}`) })
    };
}

/*
 * The line a comment starts on in the diff as it is now: the one it was written on, or the only other place its
 * lines read the same. Null when an edit changed them or left several candidates.
 */
export function currentStart(document: DiffDocument, display: DiffDisplay, comment: CommentedLines): number | null {
    const { side, lines, startLine } = comment;

    const known = document.snapshots
        ? document.sides[side].map((text, i) => ({ number: i + 1, text }))
        : display.rows.flatMap((row, i) => (row[side] === undefined ? [] : [{ number: row[side].number, text: display.lines[i]! }]));

    const starts = known.flatMap((line, at) =>
        lines.every((text, i) => known[at + i]?.text === text && known[at + i]?.number === line.number + i) ? [line.number] : []
    );

    if (starts.includes(startLine)) {
        return startLine;
    }

    // A lone brace or an empty line says nothing about where it went.
    return starts.length === 1 && lines.some((text) => /\w/.test(text)) ? starts[0]! : null;
}

/* The display line a comment stands under: its last one, or the nearest one above it while its own is folded away or gone. */
export function commentRow(display: DiffDisplay, side: DiffSourceSide, endLine: number): number {
    return Math.max(
        0,
        display.rows.findLastIndex((row) => row[side] !== undefined && row[side].number <= endLine)
    );
}

/* Where the other pane of a split diff makes room for a comment under line `line` of `side`, so the panes stay level. */
export function levelWith(aligned: readonly DiffSplitRow[], side: DiffSourceSide, line: number): { line: number; placement: 'above' | 'below' } {
    const other = side === 'old' ? 'new' : 'old';
    const at = aligned.findIndex((entry) => entry.kind === 'line' && entry[side] === line);
    const beside = aligned.slice(0, at + 1).findLast((entry) => entry.kind === 'line' && entry[other] !== undefined);

    return beside?.kind === 'line' ? { line: beside[other]!, placement: 'below' } : { line: 0, placement: 'above' };
}
