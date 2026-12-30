import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { limitAwake } from './timers.ts';

let clock: number;
let runs: number;

function now(): number {
    return clock;
}

function run(): void {
    runs += 1;
}

function pass(ms: number, asleepMs = 0): void {
    clock += ms + asleepMs;
    jest.advanceTimersByTime(ms);
}

beforeEach(() => {
    clock = 0;
    runs = 0;
    jest.useFakeTimers();
});

afterEach(() => {
    jest.useRealTimers();
});

describe('limitAwake', () => {
    test('runs once the time is up, and not after it was called off', () => {
        limitAwake(1000, run, now);
        const cancel = limitAwake(1000, run, now);
        cancel();
        pass(1000);

        expect(runs).toBe(1);
    });

    test('starts over after every sleep, so only time the machine was awake ends the work', () => {
        const cancelled = limitAwake(1000, () => expect.unreachable(), now);
        limitAwake(1000, run, now);

        pass(1000, 3_600_000);
        cancelled();
        pass(1000, 3_600_000);
        expect(runs).toBe(0);

        pass(1000);
        expect(runs).toBe(1);
    });
});
