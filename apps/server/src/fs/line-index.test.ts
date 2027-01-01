import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { appendFile, mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FsFindInFileResult } from '@ruimte/contracts';
import { findLines } from './find-lines.ts';
import { indexLines } from './line-index.ts';

let folder = '';
let path = '';

beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ruimte-lines-'));
    path = join(folder, 'app.log');
});

afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
});

const FIRST = { offset: 0, mark: 0, stride: 1024 };

describe('indexLines', () => {
    test('marks starts of lines at least a stride apart, the same whatever the pieces are', async () => {
        const text = Array.from({ length: 3000 }, (_, i) => `line ${i} ${'x'.repeat(i % 90)}`).join('\n');
        await writeFile(path, text);

        const marks: [number, number][] = [];
        let state = { offset: 0, mark: 0, breaks: 0, check: undefined as string | undefined };
        do {
            const piece = await indexLines({ path, offset: state.offset, mark: state.mark, stride: 1024, check: state.check }, 5000);
            marks.push(...piece.offsets.map((offset, i): [number, number] => [offset, state.breaks + piece.lines[i]!]));
            state = { offset: piece.next, mark: piece.offsets.at(-1) ?? state.mark, breaks: state.breaks + piece.breaks, check: piece.check };
        } while (state.offset < text.length);

        expect(state.breaks).toBe(2999);
        for (const [offset, line] of marks) {
            expect(text.slice(offset, text.indexOf('\n', offset))).toStartWith(`line ${line} `);
        }
        const whole = await indexLines({ path, ...FIRST });
        expect(marks).toEqual(whole.offsets.map((offset, i): [number, number] => [offset, whole.lines[i]!]));
    });

    test('goes on after a log grew, and refuses one that was written anew', async () => {
        await writeFile(path, 'one\ntwo\n');
        const first = await indexLines({ path, ...FIRST });
        await appendFile(path, 'three\n');
        const grown = { path, offset: first.next, mark: 0, stride: 1024, check: first.check };

        expect((await indexLines(grown)).breaks).toBe(1);

        await writeFile(path, 'ONE\nTWO\nthree\n');
        expect(indexLines(grown)).rejects.toMatchObject({ code: 'changed' });
        await writeFile(path, 'one\n');
        expect(indexLines(grown)).rejects.toMatchObject({ code: 'changed' });
    });
});

describe('findLines', () => {
    async function find(pattern: RegExp, { offset = 0, limit = 100, scan = 1e9 } = {}): Promise<FsFindInFileResult> {
        const handle = await open(path, 'r');
        try {
            return await findLines(handle, pattern, offset, limit, scan);
        } finally {
            await handle.close();
        }
    }

    test('finds every hit on its line, without the line ending', async () => {
        await writeFile(path, 'éé error error\r\nfine\r\nerror');

        expect((await find(/error/g)).matches).toEqual([
            { line: 0, column: 3, length: 5 },
            { line: 0, column: 9, length: 5 },
            { line: 2, column: 0, length: 5 }
        ]);
        expect((await find(/error$/g)).matches.map((match) => match.line)).toEqual([0, 2]);
    });

    test('goes on where the limit or the piece ended it, and finds each hit once', async () => {
        const text = Array.from({ length: 40_000 }, (_, i) => `${i % 7 === 0 ? 'hit ' : ''}${'é'.repeat(i % 60)}`).join('\n');
        await writeFile(path, text);
        const size = Buffer.byteLength(text);

        for (const options of [{ limit: 333 }, { scan: 1 }]) {
            const lines: number[] = [];
            let offset = 0;
            let line = 0;
            while (offset < size) {
                const piece = await find(/hit/g, { ...options, offset });
                lines.push(...piece.matches.map((match) => line + match.line));
                line += piece.breaks;
                offset = piece.next;
            }
            expect(lines).toEqual(Array.from({ length: Math.ceil(40_000 / 7) }, (_, i) => i * 7));
        }
    });

    test('searches the start of a line too long to hold, and what follows it', async () => {
        await writeFile(path, `hit${'x'.repeat(4 * 1024 * 1024)}hit\nhit\nhit`);

        const first = await find(/hit/g, { limit: 2 });
        expect(first.matches.map((match) => match.line)).toEqual([0, 1]);
        expect((await find(/hit/g, { offset: first.next })).matches).toEqual([{ line: 0, column: 0, length: 3 }]);
    });
});
