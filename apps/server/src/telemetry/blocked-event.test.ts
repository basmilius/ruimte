import { describe, expect, test } from 'bun:test';
import { blockCause } from './blocked-event.ts';

const NOW = 100_000;

function work(label: string, agoMs: number, holdsThread = false) {
    return { label, at: NOW - agoMs, holdsThread };
}

describe('blockCause', () => {
    test('names the work whose own code holds the thread, also right after a sleep', () => {
        const open = [work('request git.status', 5100), work('task process-table', 5300, true)];

        expect(blockCause(open, 5000, true, NOW)).toBe('task process-table for 5.3 s');
    });

    test('says the process stood still when nothing holds the thread and it just woke', () => {
        expect(blockCause([work('request git.status', 5100)], 5000, true, NOW)).toBe('the computer slept or paused the process');
    });

    test('only guesses at work that took the thread late in the silence', () => {
        expect(blockCause([work('request fs.list', 200, true)], 5000, false, NOW)).toBe('probably request fs.list for 0.2 s');
    });

    test('guesses at waiting work that began as the silence did, and never at older work', () => {
        expect(blockCause([work('http hooks', 5400), work('request fs.list', 40_000)], 5000, false, NOW)).toBe('probably http hooks for 5.4 s');
        expect(blockCause([work('request fs.list', 40_000)], 5000, false, NOW)).toBe('unknown');
        expect(blockCause([], 5000, false, NOW)).toBe('unknown');
    });
});
