import { describe, expect, test } from 'bun:test';
import { diffDocument, diffSplit, parsePatch, type DiffDocument } from '@adecore/merge';
import { commentedLines, commentRow, currentStart, levelWith, paneDisplay, unfoldedIn, type Unfolded } from './diff-comment-rows';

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
    const display = paneDisplay(small('@@ -4,3 +4,4 @@\n keep\n-old\n+fresh\n+more\n tail\n'), FOLDED, undefined);

    test('are those of the new file, or of the old one for a removed line', () => {
        expect(commentedLines(display, 2, 3)).toEqual({ side: 'new', startLine: 5, endLine: 6, lines: ['fresh', 'more'] });
        expect(commentedLines(display, 1, 1)).toEqual({ side: 'old', startLine: 5, endLine: 5, lines: ['old'] });
    });

    test('keep the removed ones as a patch when a selection runs over both', () => {
        expect(commentedLines(display, 0, 2)).toEqual({
            side: 'new',
            startLine: 4,
            endLine: 5,
            lines: ['keep', 'fresh'],
            patch: [' keep', '-old', '+fresh']
        });
    });
});

describe('where a comment stands after the file changed', () => {
    const comment = { side: 'new', startLine: 2, endLine: 2, lines: ['fresh()'] } as const;

    test('it follows its lines when they moved', () => {
        const document = small('@@ -1,2 +1,4 @@\n head\n+added\n+fresh()\n tail\n');
        const display = paneDisplay(document, FOLDED, undefined);

        expect(currentStart(document, display, comment)).toBe(3);
        expect(commentRow(display, 'new', 3)).toBe(2);
    });

    test('it stays by its line number when the lines are gone or stand in more places', () => {
        const changed = small('@@ -1,2 +1,3 @@\n head\n+other()\n tail\n');
        const twice = small('@@ -1,2 +1,4 @@\n fresh()\n+other\n+fresh()\n tail\n');

        expect(currentStart(changed, paneDisplay(changed, FOLDED, undefined), comment)).toBeNull();
        expect(currentStart(twice, paneDisplay(twice, FOLDED, undefined), comment)).toBeNull();
    });

    test('a line folded away is not taken for one that moved', () => {
        const document = far();
        const display = paneDisplay(document, FOLDED, undefined);
        const folded = { side: 'new', startLine: 20, endLine: 20, lines: ['line 20'] } as const;

        expect(currentStart(document, display, folded)).toBe(20);
        // Under the last line above it that is on screen.
        expect(display.lines[commentRow(display, 'new', 20)]).toBe('line 11');
    });
});

test('the other pane makes room beside the line, or on top when it has none above it', () => {
    const { aligned } = diffSplit(small('@@ -1,2 +1,4 @@\n+first\n head\n+added\n tail\n'));

    expect(levelWith(aligned, 'new', 2)).toEqual({ line: 0, placement: 'below' });
    expect(levelWith(aligned, 'new', 0)).toEqual({ line: 0, placement: 'above' });
});
