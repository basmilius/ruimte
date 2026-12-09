import { describe, expect, test } from 'bun:test';
import { z } from 'zod';
import { GitDiffPayloadSchema, GitDiffResultSchema, type GitDiffResult } from './git.ts';
import { applyUnifiedDiff, hydrateGitDiff, textCheck } from './unified-diff.ts';

const HEADER = 'diff --git a/file.txt b/file.txt\n--- a/file.txt\n+++ b/file.txt\n';

describe('applyUnifiedDiff', () => {
    test('applies single-hunk and multi-hunk LF patches verbatim', () => {
        const oldText = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nten\n';
        const patch = [
            HEADER,
            '@@ -1,4 +1,4 @@',
            ' one',
            '-two',
            '+TWO',
            ' three',
            ' four',
            '@@ -7,4 +7,5 @@',
            ' seven',
            ' eight',
            '-nine',
            '+NINE',
            '+nine-and-a-half',
            ' ten',
            ''
        ].join('\n');

        expect(applyUnifiedDiff(oldText, patch)).toBe('one\nTWO\nthree\nfour\nfive\nsix\nseven\neight\nNINE\nnine-and-a-half\nten\n');
    });

    test('preserves CRLF endings, mixed endings, and a UTF-8 BOM', () => {
        const oldText = '\uFEFFone\r\ntwo\r\nthree\nfour\r\n';
        const patch = `${HEADER}@@ -1,4 +1,4 @@\n \uFEFFone\r\n-two\r\n+TWO\r\n three\n four\r\n`;

        expect(applyUnifiedDiff(oldText, patch)).toBe('\uFEFFone\r\nTWO\r\nthree\nfour\r\n');
    });

    test('handles every trailing-newline transition accurately', () => {
        // Both sides lack a trailing newline.
        expect(applyUnifiedDiff('old', `${HEADER}@@ -1 +1 @@\n-old\n\\ No newline at end of file\n+new\n\\ No newline at end of file\n`)).toBe('new');

        // Old lacks trailing newline, new adds one.
        expect(applyUnifiedDiff('old', `${HEADER}@@ -1 +1 @@\n-old\n\\ No newline at end of file\n+new\n`)).toBe('new\n');

        // Old has trailing newline, new removes it.
        expect(applyUnifiedDiff('old\n', `${HEADER}@@ -1 +1 @@\n-old\n+new\n\\ No newline at end of file\n`)).toBe('new');

        // Both sides lack a trailing newline and the last line is context.
        expect(applyUnifiedDiff('a\nb', `${HEADER}@@ -1,2 +1,2 @@\n-a\n+A\n b\n\\ No newline at end of file\n`)).toBe('A\nb');

        // Tail untouched while old file lacks a trailing newline.
        const noEolOld = '1\n2\n3\n4\n5\n6\n7\n8\n9\n10';
        const earlyPatch = `${HEADER}@@ -1,4 +1,4 @@\n-1\n+ONE\n 2\n 3\n 4\n`;
        expect(applyUnifiedDiff(noEolOld, earlyPatch)).toBe('ONE\n2\n3\n4\n5\n6\n7\n8\n9\n10');

        // Deleting a final line without newline restores the prior line's trailing newline.
        expect(applyUnifiedDiff('a\nb', `${HEADER}@@ -1,2 +1 @@\n a\n-b\n\\ No newline at end of file\n`)).toBe('a\n');

        // Zero-context pure deletion of final no-newline line.
        expect(applyUnifiedDiff('a\nb', `${HEADER}@@ -2 +1,0 @@\n-b\n\\ No newline at end of file\n`)).toBe('a\n');

        // Zero-context pure insertion at EOF without trailing newline.
        expect(applyUnifiedDiff('1\n2\n3\n', `${HEADER}@@ -3,0 +4 @@\n+4\n\\ No newline at end of file\n`)).toBe('1\n2\n3\n4');
    });

    test('handles add-only, delete-only, empty lines, and header-like content lines', () => {
        expect(applyUnifiedDiff('', `${HEADER}@@ -0,0 +1,2 @@\n+a\n+b\n`)).toBe('a\nb\n');
        expect(applyUnifiedDiff('', `${HEADER}@@ -0,0 +1 @@\n+a\n\\ No newline at end of file\n`)).toBe('a');
        expect(applyUnifiedDiff('a\nb\n', `${HEADER}@@ -1,2 +0,0 @@\n-a\n-b\n`)).toBe('');
        expect(applyUnifiedDiff('\n', `${HEADER}@@ -1 +0,0 @@\n-\n`)).toBe('');
        expect(applyUnifiedDiff('', `${HEADER}@@ -0,0 +1 @@\n+\n`)).toBe('\n');
        expect(applyUnifiedDiff('\n', `${HEADER}@@ -1 +1,2 @@\n \n+\n`)).toBe('\n\n');

        const trickyOld = '@@ -1,1 +1,1 @@\ndiff --git a/x b/x\n\\ No newline at end of file\n';
        const trickyPatch = `${HEADER}@@ -1,3 +1,3 @@\n @@ -1,1 +1,1 @@\n-diff --git a/x b/x\n+diff --git a/y b/y\n \\ No newline at end of file\n`;
        expect(applyUnifiedDiff(trickyOld, trickyPatch)).toBe('@@ -1,1 +1,1 @@\ndiff --git a/y b/y\n\\ No newline at end of file\n');
    });

    test('handles unicode and files larger than 100 KiB and 65k lines without stack overflow', () => {
        const unicodeOld = 'café\n🚀 rocket\n日本語\n';
        const unicodePatch = `${HEADER}@@ -1,3 +1,3 @@\n café\n-🚀 rocket\n+🛰️ satellite\n 日本語\n`;
        expect(applyUnifiedDiff(unicodeOld, unicodePatch)).toBe('café\n🛰️ satellite\n日本語\n');

        const lines = Array.from({ length: 70_000 }, (_, i) => `line-${i}`);
        const bigOld = `${lines.join('\n')}\n`;
        const bigPatch = `${HEADER}@@ -69998,3 +69998,3 @@\n line-69997\n-line-69998\n+CHANGED-69998\n line-69999\n`;
        const bigNew = applyUnifiedDiff(bigOld, bigPatch);
        expect(bigNew).not.toBeNull();
        expect(bigNew!.length).toBeGreaterThan(500_000);
        expect(bigNew!.endsWith('line-69997\nCHANGED-69998\nline-69999\n')).toBe(true);
    });

    test('returns null on empty, mode-only, malformed, truncated, or mismatched patches', () => {
        expect(applyUnifiedDiff('a\n', '')).toBeNull();
        expect(applyUnifiedDiff('a\n', 'diff --git a/a b/a\nold mode 100644\nnew mode 100755\n')).toBeNull();
        expect(applyUnifiedDiff('a\n', `${HEADER}@@ -1 +1 @@\n-b\n+c\n`)).toBeNull();
        expect(applyUnifiedDiff('a\nb\n', `${HEADER}@@ -1,2 +1,2 @@\n a\n`)).toBeNull();
        expect(applyUnifiedDiff('a\n', `${HEADER}@@ -1 +1 @@\n-a\n+b\n+extra\n`)).toBeNull();
        expect(applyUnifiedDiff('a\n', `${HEADER}@@ -5 +5 @@\n-a\n+b\n`)).toBeNull();
        expect(applyUnifiedDiff('a\n', `${HEADER}@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b\n`)).toBeNull();
        expect(applyUnifiedDiff('a', `${HEADER}@@ -1 +1 @@\n-a\n+b\n`)).toBeNull();
        expect(applyUnifiedDiff('a\nb\n', `${HEADER}@@ -1 +1 @@\n-a\n+A\ndiff --git a/other b/other\n@@ -1 +1 @@\n-b\n+B\n`)).toBeNull();
    });
});

describe('hydrateGitDiff', () => {
    const patch = `${HEADER}@@ -1,2 +1,2 @@\n one\n-two\n+TWO\n`;

    test('reconstructs newText and drops newTextOmitted when omitted by a newer daemon', () => {
        const omitted: GitDiffResult = {
            path: 'file.txt',
            diff: patch,
            added: 1,
            deleted: 1,
            binary: false,
            oldText: 'one\ntwo\n',
            newTextOmitted: true,
            newTextCheck: textCheck('one\nTWO\n')
        };
        const hydrated = hydrateGitDiff(omitted);

        expect(hydrated).toEqual({ path: 'file.txt', diff: patch, added: 1, deleted: 1, binary: false, oldText: 'one\ntwo\n', newText: 'one\nTWO\n' });
    });

    test('leaves replies from older daemons and deleted files untouched', () => {
        const legacy = { path: 'file.txt', diff: patch, added: 1, deleted: 1, binary: false, oldText: 'one\ntwo\n', newText: 'one\nTWO\n' };
        expect(hydrateGitDiff(legacy)).toBe(legacy);

        const deleted = { path: 'file.txt', diff: patch, added: 0, deleted: 2, binary: false, oldText: 'one\ntwo\n', newText: '' };
        expect(hydrateGitDiff(deleted)).toBe(deleted);
    });

    test('answers null for a text it cannot rebuild or that is not the one the daemon checked', () => {
        const omitted = { path: 'file.txt', diff: patch, added: 1, deleted: 1, binary: false, newTextOmitted: true };

        expect(hydrateGitDiff({ ...omitted, oldText: 'mismatch\n', newTextCheck: textCheck('one\nTWO\n') })).toBeNull();
        expect(hydrateGitDiff({ ...omitted, oldText: 'one\ntwo\n', newTextCheck: textCheck('one\nTWO') })).toBeNull();
        expect(hydrateGitDiff({ ...omitted, oldText: 'one\ntwo\n' })).toBeNull();
    });

    test('checks a text by its length and its content', () => {
        expect(textCheck('')).toBe('0:811c9dc5');
        expect(textCheck('a')).toBe('1:e40c292c');
        expect(textCheck('ab')).not.toBe(textCheck('ba'));
    });

    test('schemas remain backward compatible with older daemons that strip unknown payload fields', () => {
        const LegacyPayloadSchema = z.object({
            cwd: z.string().min(1),
            path: z.string().min(1).optional(),
            scope: z.enum(['worktree', 'base', 'commit'])
        });
        const parsedByOldDaemon = LegacyPayloadSchema.safeParse({ cwd: '/repo', path: 'a.ts', scope: 'worktree', omitNewText: true });
        expect(parsedByOldDaemon.success).toBe(true);

        expect(GitDiffPayloadSchema.safeParse({ cwd: '/repo', path: 'a.ts', scope: 'worktree', omitNewText: true }).success).toBe(true);
        expect(
            GitDiffResultSchema.safeParse({
                path: 'a.ts',
                diff: patch,
                added: 1,
                deleted: 1,
                binary: false,
                oldText: 'one\ntwo\n',
                newTextOmitted: true,
                newTextCheck: '8:0'
            }).success
        ).toBe(true);
    });
});
