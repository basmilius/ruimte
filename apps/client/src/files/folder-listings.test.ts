import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import type { FsEntry } from '@ruimte/contracts';
import { useFiles } from '@/state/files';
import { settleAll } from '../../testing/settle';
import { lastListings, readTogether, rememberedListing, withReadings, type Listed } from './folder-listings';

const ROOT = '/work/atlas';
const KEY = 'here:atlas';

function file(path: string, size = 0): FsEntry {
    return { name: path.slice(path.lastIndexOf('/') + 1), path, kind: 'file', size, mtime: 0, hidden: false, ignored: false };
}

describe('folders asked for together', () => {
    beforeEach(() => {
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    test('are shown in one go', async () => {
        const shown: (readonly string[])[] = [];
        const slow = Promise.withResolvers<string>();
        readTogether([Promise.resolve('root'), slow.promise], (landed) => shown.push(landed));
        await settleAll();
        expect(shown).toEqual([]);

        slow.resolve('src');
        await settleAll();
        expect(shown).toEqual([['root', 'src']]);
    });

    test('do not wait on one that hangs, which follows by itself', async () => {
        const shown: (readonly string[])[] = [];
        const hanging = Promise.withResolvers<string>();
        readTogether([Promise.resolve('root'), hanging.promise], (landed) => shown.push(landed));
        await settleAll();
        jest.advanceTimersByTime(1000);
        expect(shown).toEqual([['root']]);

        hanging.resolve('src');
        await settleAll();
        expect(shown).toEqual([['root'], ['src']]);
    });
});

describe('what was read of a tree', () => {
    const listed: Listed = { visit: Symbol(), byDir: new Map([[ROOT, [file(`${ROOT}/a.ts`)]]]), failed: new Map(), unread: new Set() };

    test('stays the same object when a folder says what it said before, or can no longer be read', () => {
        expect(withReadings(listed, [{ dir: ROOT, entries: [file(`${ROOT}/a.ts`)] }])).toBe(listed);
        expect(withReadings(listed, [{ dir: ROOT, reason: 'denied' }])).toBe(listed);
    });

    test('takes a changed folder, and a listing clears the reason it could not be read', () => {
        const failed = withReadings(listed, [{ dir: `${ROOT}/src`, reason: 'denied' }]);
        expect([...failed.failed]).toEqual([[`${ROOT}/src`, 'denied']]);

        const read = withReadings(failed, [
            { dir: ROOT, entries: [file(`${ROOT}/a.ts`, 2)] },
            { dir: `${ROOT}/src`, entries: [] }
        ]);
        expect(read.failed.size).toBe(0);
        expect(read.byDir.get(ROOT)?.[0]?.size).toBe(2);
    });

    test('a remembered folder counts as unread until its first answer, and loses its listing when that is a failure', () => {
        const remembered: Listed = { ...listed, unread: new Set([ROOT]) };
        const gone = withReadings(remembered, [{ dir: ROOT, reason: 'gone' }]);
        expect([gone.byDir.size, gone.failed.get(ROOT)]).toEqual([0, 'gone']);

        const answered = withReadings(remembered, [{ dir: ROOT, entries: [file(`${ROOT}/a.ts`)] }]);
        expect(answered.byDir).toBe(remembered.byDir);
        expect(withReadings(answered, [{ dir: ROOT, reason: 'gone' }])).toBe(answered);
    });

    test('starts from the root and the folders still open, since a closed one is not read again', () => {
        lastListings.put(
            KEY,
            new Map([
                [ROOT, []],
                [`${ROOT}/open`, []],
                [`${ROOT}/closed`, []]
            ])
        );
        useFiles.setState({ expandedDirs: ['open'] });
        expect([...rememberedListing(KEY, ROOT).byDir.keys()]).toEqual([ROOT, `${ROOT}/open`]);
        expect(rememberedListing('there:atlas', ROOT).byDir.size).toBe(0);
        useFiles.setState({ expandedDirs: [] });
        lastListings.forget(() => true);
    });
});
