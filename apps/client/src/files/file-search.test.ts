import { expect, test } from 'bun:test';
import { FileSearch } from './file-search';

test('late results cannot replace newer results', async () => {
    const search = new FileSearch();
    const old = Promise.withResolvers<{ files: string[] }>();
    const first = search.search(() => old.promise);
    expect(await search.search(async () => ({ files: ['new'] }))).toEqual({ kind: 'ready', files: ['new'] });
    old.resolve({ files: ['old'] });
    expect(await first).toBeNull();
});

test('clearing a query or switching projects also retires errors', async () => {
    const search = new FileSearch();
    const pending = Promise.withResolvers<{ files: string[] }>();
    const result = search.search(() => pending.promise);
    search.invalidate();
    pending.reject(new Error('Offline'));
    expect(await result).toBeNull();
    expect(
        await search.search(async () => {
            throw new Error('Offline');
        })
    ).toEqual({ kind: 'error', message: 'Offline' });
    expect(await search.search(async () => ({ files: [] }))).toEqual({ kind: 'ready', files: [] });
});
