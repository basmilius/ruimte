import { describe, expect, test } from 'bun:test';
import { diffDocument, diffSplit, parsePatch, type DiffDocument } from '@adecore/merge';
import { commentedLines, commentRow, currentStart, levelWith, paneDisplay, unfoldedIn, type CommentedLines, type Unfolded } from './diff-comment-rows';

const FOLDED: Unfolded = new Map();

function numbered(count: number, change: Record<number, string> = {}): string {
    return Array.from({ length: count }, (_, i) => `${change[i + 1] ?? `line ${i + 1}`}\n`).join('');
}

function patchOf(hunks: string): string {
    return `--- a/cart.ts\n+++ b/cart.ts\n${hunks}`;
}

const FAR = patchOf('@@ -9,3 +9,3 @@\n line 9\n-line 10\n+ten\n line 11\n@@ -29,3 +29,3 @@\n line 29\n-line 30\n+thirty\n line 31\n');

function far(): DiffDocument {
    return diffDocument(parsePatch(FAR), { old: numbered(40), new: numbered(40, { 10: 'ten', 30: 'thirty' }) });
}

function small(hunks: string): DiffDocument {
    return diffDocument(parsePatch(patchOf(hunks)), undefined);
}

/* A whole file whose last line changed, so every other line can be unfolded. */
function whole(lines: readonly string[]): DiffDocument {
    const [before, after] = ['was', 'is'].map((last) => [...lines, last].map((line) => `${line}\n`).join(''));
    const at = lines.length + 1;

    return diffDocument(parsePatch(patchOf(`@@ -${at} +${at} @@\n-was\n+is\n`)), { old: before!, new: after! });
}

/* A comment on line `line` of the new file. */
function commentOn(document: DiffDocument, line: number): CommentedLines {
    const display = paneDisplay(document, new Map([0, 1, 2].map((gap) => [gap, Infinity])), undefined);
    const row = display.rows.findIndex((entry) => entry.new?.number === line);

    return commentedLines(document, display, row, row)!;
}

function startIn(document: DiffDocument, comment: CommentedLines): number {
    return currentStart(document, paneDisplay(document, FOLDED, undefined), comment);
}

describe('which gaps a person unfolded', () => {
    test('is read back from the lines a pane gained, one gap after another', () => {
        const document = far();
        let known = FOLDED;

        // Before the first hunk, half of what is between the two from both ends, and the rest of that.
        for (const unfolded of [
            new Map([[0, 8]]),
            new Map([
                [0, 8],
                [1, 4]
            ]),
            new Map([
                [0, 8],
                [1, 20]
            ])
        ]) {
            const text = paneDisplay(document, unfolded, undefined).lines;
            const found = unfoldedIn(document, known, [{ lines: text }])!;

            expect(paneDisplay(document, found, undefined)).toEqual(paneDisplay(document, unfolded, undefined));
            known = found;
        }
    });

    test('waits until both panes of a split diff have the lines', () => {
        const document = far();
        const unfolded = new Map([[2, 9]]);
        const before = paneDisplay(document, FOLDED, 'new').lines;
        const old = paneDisplay(document, unfolded, 'old').lines;
        const fresh = paneDisplay(document, unfolded, 'new').lines;

        expect(
            unfoldedIn(document, FOLDED, [
                { side: 'old', lines: old },
                { side: 'new', lines: before }
            ])
        ).toBeNull();
        expect(
            unfoldedIn(document, FOLDED, [
                { side: 'old', lines: old },
                { side: 'new', lines: fresh }
            ])
        ).toEqual(unfolded);
    });

    test('is unknown while a pane draws another diff', () => {
        expect(unfoldedIn(far(), FOLDED, [{ lines: ['something', 'else'] }])).toBeNull();
    });
});

describe('the lines a comment is about', () => {
    const document = small('@@ -4,3 +4,4 @@\n keep\n-old\n+fresh\n+more\n tail\n');
    const display = paneDisplay(document, FOLDED, undefined);

    test('are those of the new file, or of the old one for a removed line', () => {
        expect(commentedLines(document, display, 2, 3)).toMatchObject({ side: 'new', startLine: 5, endLine: 6, lines: ['fresh', 'more'] });
        expect(commentedLines(document, display, 1, 1)).toMatchObject({ side: 'old', startLine: 5, endLine: 5, lines: ['old'] });
    });

    test('keep the removed ones as a patch when a selection runs over both', () => {
        expect(commentedLines(document, display, 0, 2)).toMatchObject({
            side: 'new',
            startLine: 4,
            endLine: 5,
            lines: ['keep', 'fresh'],
            patch: [' keep', '-old', '+fresh']
        });
    });

    test('have a mark where a selection runs over lines the diff does not show', () => {
        const folded = paneDisplay(far(), FOLDED, undefined);
        const [from, to] = ['line 11', 'line 29'].map((text) => folded.lines.indexOf(text));

        expect(commentedLines(far(), folded, from!, to!)).toMatchObject({
            startLine: 11,
            endLine: 29,
            lines: ['line 11', '[lines the diff does not show]', 'line 29']
        });
        expect(commentedLines(far(), folded, from! - 1, to! + 1)!.patch).toEqual([
            '+ten',
            ' line 11',
            '[lines the diff does not show]',
            ' line 29',
            '-line 30'
        ]);
    });
});

describe('where a comment stands after the file changed', () => {
    const TWICE = ['first {', 'return null;', '}', '', 'second {', 'const count = 1;', '', 'return null;', '}'];

    test('it follows its lines when they moved', () => {
        const comment = commentOn(small('@@ -1,2 +1,3 @@\n head\n+fresh()\n tail\n'), 2);
        const document = small('@@ -1,2 +1,4 @@\n head\n+added\n+fresh()\n tail\n');

        expect(startIn(document, comment)).toBe(3);
        expect(commentRow(paneDisplay(document, FOLDED, undefined), 'new', 3)).toBe(2);
    });

    test('it stays by its line number when its lines are gone, also when another place reads the same', () => {
        const comment = commentOn(whole(TWICE), 2);

        expect(startIn(whole(TWICE.toSpliced(1, 1)), comment)).toBe(2);
        expect(startIn(whole(TWICE.toSpliced(1, 1, 'return 0;')), comment)).toBe(2);
    });

    test('it moves along with the lines around it, also when its old line now reads the same', () => {
        const comment = commentOn(whole(TWICE), 2);

        expect(startIn(whole(['zero {', 'return null;', '} // zero', ...TWICE]), comment)).toBe(5);
    });

    test('it stays when nothing around it told its place from another one', () => {
        const same = ['a', 'b', 'c', 'return null;', 'd', 'e', 'f'];
        const comment = commentOn(whole([...same, 'between', ...same]), 4);

        expect(startIn(whole(['a', 'b', 'c', 'd', 'e', 'f', 'between', ...same]), comment)).toBe(4);
    });

    test('with only a patch, a line outside its hunks is where it was', () => {
        const comment = commentOn(small('@@ -39,3 +39,3 @@\n above\n-was\n+return null;\n below\n'), 40);
        const elsewhere = small('@@ -201,3 +201,3 @@\n above\n-other\n+return null;\n below\n');

        expect(startIn(elsewhere, comment)).toBe(40);
    });

    test('a line folded away is not taken for one that moved', () => {
        const document = far();
        const display = paneDisplay(document, FOLDED, undefined);

        expect(startIn(document, commentOn(document, 20))).toBe(20);
        // Under the last line above it that is on screen.
        expect(display.lines[commentRow(display, 'new', 20)]).toBe('line 11');
    });
});

test('the other pane makes room beside the line, or on top when it has none above it', () => {
    const { aligned } = diffSplit(small('@@ -1,2 +1,4 @@\n+first\n head\n+added\n tail\n'));

    expect(levelWith(aligned, 'new', 2)).toEqual({ line: 0, placement: 'below' });
    expect(levelWith(aligned, 'new', 0)).toEqual({ line: 0, placement: 'above' });
});
