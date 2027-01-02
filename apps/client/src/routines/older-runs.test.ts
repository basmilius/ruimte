import { describe, expect, test } from 'bun:test';
import { ROUTINE_LIMITS, zonedTime, type RoutineListResult } from '@ruimte/contracts';
import { AMS, NOW, routineEntry, routineRun } from '../../testing/routine-fixtures';
import { listMisses, weekAround } from './older-runs';

const HOUR_MS = 60 * 60_000;

function listed(count: number): RoutineListResult {
    const runs = Array.from({ length: count }, (_, index) =>
        routineRun(`r${index}`, 25, { state: 'done', due: NOW - index * HOUR_MS, at: NOW - index * HOUR_MS })
    );

    return { routines: [routineEntry('hourly', 'Hourly', { runs })], revs: {}, timeZone: AMS };
}

test('a week is read from Monday to Monday, an hour longer where the clocks go back', () => {
    const week = weekAround('2026-10-25', AMS);

    expect(week).toEqual({ from: zonedTime(2026, 10, 19, 0, 0, AMS), to: zonedTime(2026, 10, 26, 0, 0, AMS) });
    expect(week.to - week.from).toBe((7 * 24 + 1) * HOUR_MS);
    expect(weekAround('2026-10-19', AMS)).toEqual(week);
});

describe('the list of a machine', () => {
    test('has every run of this week while no routine had more than it lists', () => {
        expect(listMisses(listed(3), weekAround('2026-10-25', AMS), NOW)).toBe(false);
    });

    test('misses runs of this week once a routine had more than it lists', () => {
        expect(listMisses(listed(ROUTINE_LIMITS.runsListed), weekAround('2026-10-25', AMS), NOW)).toBe(true);
    });

    test('misses a week from before it starts, and nothing of one still to come', () => {
        expect(listMisses(listed(3), weekAround('2026-10-05', AMS), NOW)).toBe(true);
        expect(listMisses(listed(ROUTINE_LIMITS.runsListed), weekAround('2026-10-26', AMS), NOW)).toBe(false);
    });
});
