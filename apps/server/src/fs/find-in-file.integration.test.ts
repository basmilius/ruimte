import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findInFile } from './find-in-file.ts';

let folder = '';
let path = '';

beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ruimte-find-'));
    path = join(folder, 'app.log');
    await writeFile(path, `first ERROR\nsecond\n${'a'.repeat(60)}!\n`);
});

afterAll(async () => {
    await rm(folder, { recursive: true, force: true });
});

test('searches as the find bar asks, on a worker', async () => {
    expect((await findInFile({ path, query: 'error', offset: 0, limit: 10 })).matches).toEqual([{ line: 0, column: 6, length: 5 }]);
    expect((await findInFile({ path, query: 'error', caseSensitive: true, offset: 0, limit: 10 })).matches).toEqual([]);
    expect((await findInFile({ path, query: '^s\\w+$', regex: true, offset: 0, limit: 10 })).matches).toEqual([{ line: 1, column: 0, length: 6 }]);
    expect(findInFile({ path, query: '(', regex: true, offset: 0, limit: 10 })).rejects.toMatchObject({ code: 'invalid-query' });
});

test('a pattern that never ends is stopped and says so', async () => {
    const search = findInFile({ path, query: '^(a+)+$', regex: true, offset: 0, limit: 10 }, (stop) => {
        const turn = setImmediate(stop);

        return () => clearImmediate(turn);
    });

    await expect(search).rejects.toMatchObject({ code: 'too-slow' });
});
