import type { DiffSourceSide } from '@adecore/editor-react';
import { diffDisplay, diffSplit, type DiffDisplay, type DiffDocument, type DiffSplitRow } from '@adecore/merge';

/* How many lines a person unfolded of each gap, by the gap's id. */
export type Unfolded = ReadonlyMap<number, number>;

/* What a pane of a diff draws: one side of a split diff, or both in one text without a side. */
export interface PaneText {
    readonly side?: DiffSourceSide;
    readonly lines: readonly string[];
}

/* The lines of a file a comment is about, as they read and were numbered when it was written. */
export interface CommentedLines {
    readonly side: DiffSourceSide;
    /* One-based and inclusive, in the file as `side` has it. */
    readonly startLine: number;
    readonly endLine: number;
    readonly lines: readonly string[];
    /* The same stretch as a patch, when it takes in lines of both sides. */
    readonly patch?: readonly string[];
    /* The few lines above and below it, nearest first. Empty where they would fit another place just as well. */
    readonly above: readonly string[];
    readonly below: readonly string[];
}

/* The lines of one side by their number: all of them, or only those in the hunks when there is just a patch. */
type KnownLines = ReadonlyMap<number, string>;

const AROUND = 3;

/* Stands in the quote where a selection runs over lines the diff does not show. */
const LEFT_OUT = '[lines the diff does not show]';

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

function knownLines(document: DiffDocument, display: DiffDisplay, side: DiffSourceSide): KnownLines {
    return new Map(
        document.snapshots
            ? document.sides[side].map((text, i) => [i + 1, text])
            : display.rows.flatMap((row, i) => (row[side] === undefined ? [] : [[row[side].number, display.lines[i]!]]))
    );
}

/* Whether `lines` stand from line `at` on, reading down or up. */
function standAt(known: KnownLines, at: number, step: 1 | -1, lines: readonly string[]): boolean {
    return lines.every((text, i) => known.get(at + i * step) === text);
}

function nearby(known: KnownLines, at: number, step: 1 | -1): string[] {
    const lines: string[] = [];

    for (let line = at; lines.length < AROUND && known.has(line); line += step) {
        lines.push(known.get(line)!);
    }

    return lines;
}

/* The lines where a comment's own lines stand with those above or below it beside them. */
function placesOf(known: KnownLines, { lines, above, below }: Pick<CommentedLines, 'lines' | 'above' | 'below'>): number[] {
    return [...known.keys()].filter(
        (at) =>
            standAt(known, at, 1, lines) &&
            ((above.length > 0 && standAt(known, at - 1, -1, above)) || (below.length > 0 && standAt(known, at + lines.length, 1, below)))
    );
}

/* The display lines `from` to `to`, zero-based and inclusive, as what a comment on them is about. */
export function commentedLines(document: DiffDocument, display: DiffDisplay, from: number, to: number): CommentedLines | null {
    const rows = display.rows.slice(from, to + 1).map((row, i) => ({
        row,
        text: display.lines[from + i]!,
        leftOut: i > 0 && display.gaps.some((gap) => gap.before === from + i) ? [LEFT_OUT] : []
    }));
    const side = rows.some(({ row }) => row.new !== undefined) ? 'new' : 'old';
    const own = rows.filter(({ row }) => row[side] !== undefined);
    const start = own[0]?.row[side];
    const end = own.at(-1)?.row[side];

    if (start === undefined || end === undefined) {
        return null;
    }

    const known = knownLines(document, display, side);
    const lines = own.flatMap(({ text, leftOut }) => [...leftOut, text]);
    const above = nearby(known, start.number - 1, -1);
    const below = nearby(known, end.number + 1, 1);

    return {
        side,
        startLine: start.number,
        endLine: end.number,
        lines,
        ...(own.length === rows.length ? {} : { patch: rows.flatMap(({ row, text, leftOut }) => [...leftOut, `${SIGNS[row.change]}${text}`]) }),
        above: placesOf(known, { lines, above, below: [] }).length === 1 ? above : [],
        below: placesOf(known, { lines, above: [], below }).length === 1 ? below : []
    };
}

/*
 * The line a comment starts on in the diff as it is now: the only place where its lines stand with the ones around
 * them. In doubt that is the line it was written on.
 */
export function currentStart(document: DiffDocument, display: DiffDisplay, comment: CommentedLines): number {
    const { side, startLine } = comment;
    const known = knownLines(document, display, side);

    // With only a patch, a line outside its hunks may well be where it was.
    if (!document.snapshots && !known.has(startLine)) {
        return startLine;
    }

    const places = placesOf(known, comment);

    return places.length === 1 ? places[0]! : startLine;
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
