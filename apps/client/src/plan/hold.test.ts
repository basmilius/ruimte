import { describe, expect, test } from 'bun:test';
import { Hold } from '@/plan/hold';
import { ManualTimers } from '../../testing/manual-timers';

const HOLD_MS = 1500;

function setup() {
    const clock = new ManualTimers();
    let changes = 0;

    const hold = new Hold<string>(
        HOLD_MS,
        (a, b) => a === b,
        (callback, ms) => {
            const timer = clock.set(callback, ms);

            return () => clock.clear(timer);
        }
    );

    hold.subscribe(() => changes++);
    return { clock, hold, changes: () => changes };
}

describe('a held value', () => {
    test('keeps the last value for the hold after it went away, then lets go', () => {
        const { clock, hold, changes } = setup();
        hold.set('fix');
        hold.set(null);
        clock.tick(HOLD_MS - 1);
        expect(hold.get()).toBe('fix');
        clock.tick(1);
        expect(hold.get()).toBeNull();
        expect(changes()).toBe(2);
    });

    test('a new value during the hold replaces the old one without letting go in between', () => {
        const { clock, hold, changes } = setup();
        hold.set('fix');
        hold.set(null);
        clock.tick(800);
        hold.set('test');
        expect(hold.get()).toBe('test');
        clock.tick(HOLD_MS * 2);
        expect(hold.get()).toBe('test');
        expect(changes()).toBe(2);
        expect(clock.size).toBe(0);
    });

    test('repeated absence does not push the release further out', () => {
        const { clock, hold } = setup();
        hold.set('fix');
        hold.set(null);
        clock.tick(1000);
        hold.set(null);
        clock.tick(500);
        expect(hold.get()).toBeNull();
    });

    test('a value shows up at once, and an equal one notifies nobody', () => {
        const { hold, changes } = setup();
        hold.set('fix');
        expect(hold.get()).toBe('fix');
        hold.set('fix');
        expect(changes()).toBe(1);
    });

    test('nothing to hold schedules nothing', () => {
        const { clock, hold } = setup();
        hold.set(null);
        expect(clock.size).toBe(0);
    });

    test('dispose drops a pending release', () => {
        const { clock, hold } = setup();
        hold.set('fix');
        hold.set(null);
        hold.dispose();
        clock.tick(HOLD_MS);
        expect(hold.get()).toBe('fix');
        expect(clock.size).toBe(0);
    });
});
