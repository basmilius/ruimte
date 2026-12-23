/*
 * The time of a test, which `clock` of a test server moves: `Date` always, and the timers of the test with it once
 * `jest.useFakeTimers()` holds them.
 */
import { jest, setSystemTime } from 'bun:test';

let moved = false;

/* `Date` alone, as over a computer that sleeps: no timer comes any closer. */
export function moveDate(ms: number): void {
    const to = new Date(Date.now() + ms);

    if (jest.isFakeTimers()) {
        jest.setSystemTime(to);
    } else {
        moved = true;
        setSystemTime(to);
    }
}

export function passTime(ms: number): void {
    if (jest.isFakeTimers()) {
        jest.advanceTimersByTime(ms);
    } else {
        moveDate(ms);
    }
}

/* Gives a test after this one its own time again. A time a test set itself is its own to put back. */
export function restoreTime(): void {
    if (moved) {
        moved = false;
        setSystemTime();
    }
}
