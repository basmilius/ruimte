import { beforeEach, describe, expect, test } from 'bun:test';
import { symlink, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { applyUnifiedDiff, hydrateGitDiff, textCheck } from '@ruimte/contracts';
import { diffCheckout, diffFile, type DiffOptions } from './diff.ts';
import { mergeBaseWith } from './status.ts';
import { conflictOver, gitIn, initRepo, repoPerTest } from './test-repo.ts';

const ORIGINAL = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nten\n';

describe('diffFile with the whole texts', () => {
    const currentRoot = repoPerTest('ruimte-diff', (dir) => initRepo(join(dir, 'repo'), { 'tracked.txt': ORIGINAL }));
    let root: string;
    let repo: string;

    const write = (name: string, body: string): Promise<void> => writeFile(join(repo, name), body);
    const worktree = (staged = false, ignoreWhitespace = false): DiffOptions => ({ scope: 'worktree', staged, ignoreWhitespace });

    beforeEach(() => {
        root = currentRoot();
        repo = join(root, 'repo');
    });

    test('the unstaged half reads the index against the working tree', async () => {
        const changed = ORIGINAL.replace('two', 'TWO').replace('nine', 'NINE');
        await write('tracked.txt', changed);
        const diff = await diffFile(repo, 'tracked.txt', worktree(), null);
        expect(diff.oldText).toBe(ORIGINAL);
        expect(diff.newText).toBe(changed);
    });

    test('the staged half reads HEAD against the index, whatever the working tree holds since', async () => {
        const staged = ORIGINAL.replace('two', 'TWO');
        await write('tracked.txt', staged);
        await gitIn(repo, ['add', 'tracked.txt']);
        await write('tracked.txt', `${staged}eleven\n`);
        const diff = await diffFile(repo, 'tracked.txt', worktree(true), null);
        expect(diff.oldText).toBe(ORIGINAL);
        expect(diff.newText).toBe(staged);
        expect(diff.diff).toContain('+TWO');
        expect(diff.diff).not.toContain('+eleven');
        const unstaged = await diffFile(repo, 'tracked.txt', worktree(), null);
        expect(unstaged).toMatchObject({ oldText: staged, newText: `${staged}eleven\n` });
        expect(unstaged.diff).toContain('+eleven');
        expect(unstaged.diff).not.toContain('+TWO');
    });

    test('a staged rename shows only the lines that changed since the old path', async () => {
        const changed = ORIGINAL.replace('two', 'TWO');
        await gitIn(repo, ['mv', 'tracked.txt', 'moved.txt']);
        await write('moved.txt', changed);
        await gitIn(repo, ['add', 'moved.txt']);

        const diff = await diffFile(repo, 'moved.txt', worktree(true), null);

        expect(diff).toMatchObject({ path: 'moved.txt', oldPath: 'tracked.txt', added: 1, deleted: 1, oldText: ORIGINAL, newText: changed });
        expect(diff.diff).toContain('-two\n+TWO\n');
    });

    test('a staged file that only moved carries its text on both sides', async () => {
        await gitIn(repo, ['mv', 'tracked.txt', 'moved.txt']);

        const diff = await diffFile(repo, 'moved.txt', worktree(true), null);

        expect(diff).toMatchObject({ oldPath: 'tracked.txt', added: 0, deleted: 0, oldText: ORIGINAL, newText: ORIGINAL });
    });

    test('an untracked file has nothing on its old side', async () => {
        await write('fresh.txt', 'a\nb\n');
        const diff = await diffFile(repo, 'fresh.txt', worktree(), null);
        expect(diff).toMatchObject({ path: 'fresh.txt', oldText: '', newText: 'a\nb\n', added: 2, deleted: 0, binary: false });
        expect(diff.diff).toContain('+a');
        expect(diff.diff).toContain('+b');
    });

    test('a deleted file has nothing on its new side', async () => {
        await unlink(join(repo, 'tracked.txt'));
        const diff = await diffFile(repo, 'tracked.txt', worktree(), null);
        expect(diff).toMatchObject({ oldText: ORIGINAL, newText: '' });
    });

    test('a staged deletion shows what it deletes, also beside a new file at the same path', async () => {
        await gitIn(repo, ['rm', '--quiet', 'tracked.txt']);
        const deletion = { oldText: ORIGINAL, newText: '', added: 0, deleted: 10 };
        expect(await diffFile(repo, 'tracked.txt', worktree(true), null)).toMatchObject(deletion);

        await write('tracked.txt', 'fresh\n');
        expect(await diffFile(repo, 'tracked.txt', worktree(true), null)).toMatchObject(deletion);
        expect(await diffFile(repo, 'tracked.txt', worktree(), null)).toMatchObject({ oldText: '', newText: 'fresh\n', added: 1, deleted: 0 });
    });

    test('a file in conflict shows the working tree against HEAD, whichever half was open', async () => {
        const ours = ORIGINAL.replace('two', 'our two');
        await conflictOver(repo, 'tracked.txt', ours, ORIGINAL.replace('two', 'their two'));

        const diff = await diffFile(repo, 'tracked.txt', worktree(), null);
        expect(diff).toMatchObject({ added: 4, deleted: 0, oldText: ours });
        expect(diff.diff).toStartWith('diff --git ');
        expect(diff.diff).toContain('+their two\n');
        expect(await diffFile(repo, 'tracked.txt', worktree(true), null)).toEqual(diff);
    });

    test('the base scope reads the merge base against the working tree', async () => {
        await gitIn(repo, ['checkout', '-q', '-b', 'feature']);
        const committed = ORIGINAL.replace('two', 'TWO');
        await write('tracked.txt', committed);
        await gitIn(repo, ['commit', '-q', '-am', 'more']);
        await write('tracked.txt', `${committed}eleven\n`);
        const diff = await diffFile(repo, 'tracked.txt', { scope: 'base', staged: false, ignoreWhitespace: false }, await mergeBaseWith(repo, undefined));
        expect(diff.oldText).toBe(ORIGINAL);
        expect(diff.newText).toBe(`${committed}eleven\n`);
        expect(diff.added).toBe(2);
        expect(diff.diff).toContain('+TWO');
        expect(diff.diff).toContain('+eleven');
    });

    test('ignoring whitespace keeps the texts as they are', async () => {
        const changed = ORIGINAL.replace('two', '  two').replace('nine', 'NINE');
        await write('tracked.txt', changed);
        const diff = await diffFile(repo, 'tracked.txt', worktree(false, true), null);
        expect(diff.added).toBe(1);
        expect(diff.newText).toBe(changed);
    });

    test('a header-like line removed from the file does not mark a side as missing', async () => {
        await write('tracked.txt', '-- /dev/null\n');
        await gitIn(repo, ['add', 'tracked.txt']);
        await write('tracked.txt', 'changed\n');
        const diff = await diffFile(repo, 'tracked.txt', worktree(), null);
        expect(diff).toMatchObject({ oldText: '-- /dev/null\n', newText: 'changed\n' });
    });

    test('snapshots preserve CRLF contents and a UTF-8 byte order mark', async () => {
        // Keep the fixture's blob bytes independent of the runner's newline conversion.
        await gitIn(repo, ['config', '--local', 'core.autocrlf', 'false']);
        const original = '\uFEFFone\r\ntwo\r\nthree\r\n';
        const changed = original.replace('two', 'TWO');
        await write('tracked.txt', original);
        await gitIn(repo, ['add', 'tracked.txt']);
        await write('tracked.txt', changed);
        const diff = await diffFile(repo, 'tracked.txt', worktree(), null);
        expect(diff).toMatchObject({ oldText: original, newText: changed });
    });

    test('a patch normalized by Git is kept without incompatible raw snapshots', async () => {
        await gitIn(repo, ['config', '--local', 'core.autocrlf', 'input']);
        await write('tracked.txt', 'one\r\ntwo\r\nthree\r\n');
        await gitIn(repo, ['add', 'tracked.txt']);
        await write('tracked.txt', 'one\r\nTWO\r\nthree\r\n');
        const diff = await diffFile(repo, 'tracked.txt', worktree(), null);
        expect(diff.diff).toContain('+TWO');
        expect(diff.oldText).toBeUndefined();
        expect(diff.newText).toBeUndefined();
    });

    test('snapshots preserve missing final newlines on both sides', async () => {
        await write('tracked.txt', 'old');
        await gitIn(repo, ['add', 'tracked.txt']);
        await write('tracked.txt', 'new');
        const diff = await diffFile(repo, 'tracked.txt', worktree(), null);
        expect(diff).toMatchObject({ oldText: 'old', newText: 'new' });
        expect(diff.diff).toContain('\\ No newline at end of file');
    });

    test('a file without a change carries no texts', async () => {
        const diff = await diffFile(repo, 'tracked.txt', worktree(), null);
        expect(diff.diff).toBe('');
        expect(diff.oldText).toBeUndefined();
    });

    test('a side over the cap leaves both texts out and keeps the patch', async () => {
        const large = 'x'.repeat(1024).concat('\n').repeat(600);
        await write('large.txt', large);
        await gitIn(repo, ['add', 'large.txt']);
        await gitIn(repo, ['commit', '-q', '-m', 'large']);
        await write('large.txt', `changed\n${large}`);
        const diff = await diffFile(repo, 'large.txt', worktree(), null);
        expect(diff.diff).toContain('+changed');
        expect(diff.oldText).toBeUndefined();
        expect(diff.newText).toBeUndefined();
    });

    test('a diff git cannot read is a failure, not a file that is too large or a checkout without changes', async () => {
        await expect(diffFile(repo, 'tracked.txt', { ...worktree(), scope: 'commit', commit: 'missing' }, null)).rejects.toMatchObject({ code: 'git-failed' });
        await expect(diffCheckout(repo, 'missing')).rejects.toMatchObject({ code: 'git-failed' });
    });

    test('a path that climbs out of the checkout is refused', async () => {
        await writeFile(join(root, 'outside.txt'), 'secret\n');
        for (const path of ['../outside.txt', join(root, 'outside.txt'), 'missing/../../outside.txt']) {
            await expect(diffFile(repo, path, worktree(), null)).rejects.toMatchObject({ code: 'outside-checkout' });
        }
    });

    test('a path through a symlinked folder out of the checkout is refused', async () => {
        await writeFile(join(root, 'outside.txt'), 'secret\n');
        await symlink(root, join(repo, 'up'));
        await expect(diffFile(repo, 'up/outside.txt', worktree(), null)).rejects.toMatchObject({ code: 'outside-checkout' });
    });

    test('a symlink out of the repository is never read', async () => {
        await writeFile(join(root, 'outside.txt'), 'secret\n');
        await symlink(join(root, 'outside.txt'), join(repo, 'link.txt'));
        const diff = await diffFile(repo, 'link.txt', worktree(), null);
        expect(diff.newText).toBeUndefined();
    });

    test('omitNewText leaves newText off the reply for edited, untracked, CRLF, and no-newline files and reconstructs identically', async () => {
        await gitIn(repo, ['config', '--local', 'core.autocrlf', 'false']);
        const cases: Array<{ name: string; initial?: string; next: string }> = [
            { name: 'tracked.txt', next: ORIGINAL.replace('two', 'TWO').replace('nine', 'NINE') },
            { name: 'untracked.txt', next: 'fresh\nlines\nwithout-eol' },
            { name: 'crlf.txt', initial: '\uFEFFone\r\ntwo\r\nthree\r\n', next: '\uFEFFone\r\nTWO\r\nthree\r\n' },
            { name: 'no-eol-both.txt', initial: 'old', next: 'new' },
            { name: 'no-eol-add.txt', initial: 'old', next: 'new\n' },
            { name: 'no-eol-drop.txt', initial: 'old\n', next: 'new' },
            { name: 'no-eol-tail.txt', initial: '1\n2\n3\n4\n5\n6\n7\n8\n9\n10', next: 'ONE\n2\n3\n4\n5\n6\n7\n8\n9\n10' }
        ];

        for (const item of cases) {
            if (item.initial !== undefined) {
                await write(item.name, item.initial);
                await gitIn(repo, ['add', item.name]);
            }

            await write(item.name, item.next);
            const omitted = await diffFile(repo, item.name, { ...worktree(), omitNewText: true }, null);

            expect(omitted.newText).toBeUndefined();
            expect(omitted.newTextOmitted).toBe(true);
            expect(applyUnifiedDiff(omitted.oldText!, omitted.diff)).toBe(item.next);
            expect(omitted.newTextCheck).toBe(textCheck(item.next));
            expect(hydrateGitDiff(omitted)?.newText).toBe(item.next);
        }
    });

    test('omitNewText keeps newText empty for deleted files and falls back when ignoreWhitespace hides edits', async () => {
        await unlink(join(repo, 'tracked.txt'));
        const deleted = await diffFile(repo, 'tracked.txt', { ...worktree(), omitNewText: true }, null);
        expect(deleted.oldText).toBe(ORIGINAL);
        expect(deleted.newText).toBe('');
        expect(deleted.newTextOmitted).toBeUndefined();

        const whitespaceChanged = ORIGINAL.replace('two', '  two').replace('nine', 'NINE');
        await write('tracked.txt', whitespaceChanged);
        const ignored = await diffFile(repo, 'tracked.txt', { ...worktree(false, true), omitNewText: true }, null);
        expect(ignored.newText).toBe(whitespaceChanged);
        expect(ignored.newTextOmitted).toBeUndefined();
    });

    test('omitNewText cuts the reply for a file of more than 100 KiB roughly in half', async () => {
        const lines = Array.from({ length: 2400 }, (_, i) => `export const entry_${i} = "${((i * 2654435761) >>> 0).toString(36)}_${i.toString(16)}";`);
        const oldBody = `${lines.join('\n')}\n`;
        const nextLines = [...lines];
        nextLines[1200] = 'export const entry_1200 = "edited_value";';
        const newBody = `${nextLines.join('\n')}\n`;

        await write('large-module.ts', oldBody);
        await gitIn(repo, ['add', 'large-module.ts']);
        await write('large-module.ts', newBody);

        const full = await diffFile(repo, 'large-module.ts', worktree(), null);
        const compact = await diffFile(repo, 'large-module.ts', { ...worktree(), omitNewText: true }, null);

        const fullRaw = Buffer.byteLength(JSON.stringify(full));
        const compactRaw = Buffer.byteLength(JSON.stringify(compact));

        expect(compact.newText).toBeUndefined();
        expect(compact.newTextOmitted).toBe(true);
        expect(hydrateGitDiff(compact)?.newText).toBe(newBody);
        expect(compactRaw).toBeLessThan(fullRaw * 0.55);
    });
});
