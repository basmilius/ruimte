import { describe, expect, setSystemTime, test } from 'bun:test';
import { REQUEST_SCHEMAS } from '@ruimte/contracts';
import { WorkBoard } from './work-board.ts';

/* What the watchdog's worker reads, on the same memory as the main thread writes. */
function seenBy(board: WorkBoard): string[] {
    return new WorkBoard(board.buffer).open().map((work) => `${work.label} ${work.holdsThread ? 'holds' : 'waits'}`);
}

describe('WorkBoard', () => {
    test('shows work that holds the thread while it runs, and nothing after it', () => {
        const board = new WorkBoard();

        expect(board.track('request fs.list', () => seenBy(board))).toEqual(['request fs.list holds']);
        expect(seenBy(board)).toEqual([]);
    });

    test('shows the newest work first, also when all of it began in one millisecond', () => {
        const board = new WorkBoard();
        setSystemTime(1_000);

        try {
            const seen = board.track('http context', () => board.track('tool fs_list', () => board.track('request fs.list', () => seenBy(board))));

            expect(seen).toEqual(['request fs.list holds', 'tool fs_list holds', 'http context holds']);
        } finally {
            setSystemTime();
        }
    });

    test('shows work after its first wait as waiting until it settles', async () => {
        const board = new WorkBoard();
        const read = Promise.withResolvers<string>();
        const answer = board.track('tool node_list', () => read.promise);

        expect(seenBy(board)).toEqual(['tool node_list waits']);

        read.resolve('done');

        expect(await answer).toBe('done');
        expect(seenBy(board)).toEqual([]);
    });

    test('lets go of work that fails and passes the failure on', async () => {
        const board = new WorkBoard();

        expect(() =>
            board.track('task a', () => {
                throw new Error('at once');
            })
        ).toThrow('at once');
        await expect(board.track('task b', () => Promise.reject(new Error('later')))).rejects.toThrow('later');
        expect(seenBy(board)).toEqual([]);
    });

    test('runs more work than it has room for, and has room again after it', async () => {
        const board = new WorkBoard();
        const wait = Promise.withResolvers<void>();
        const all = Array.from({ length: 100 }, (_, i) => board.track(`task ${i}`, () => wait.promise.then(() => i)));

        expect(seenBy(board)).toHaveLength(64);

        wait.resolve();

        expect((await Promise.all(all)).at(-1)).toBe(99);
        expect(seenBy(board)).toEqual([]);
    });

    test('has room for the name of every request', () => {
        const board = new WorkBoard();
        const longest = Object.keys(REQUEST_SCHEMAS)
            .map((type) => `request ${type}`)
            .reduce((left, right) => (right.length > left.length ? right : left));

        expect(board.track(longest, () => seenBy(board))).toEqual([`${longest} holds`]);
    });
});
