import { expect, test } from 'bun:test';
import { csvOf, markdownOf } from '../client/export';
import { shareOut } from '../server/ledger';
import { lastDue } from '../server/summary';
import { addDays, isDay, mondayOf } from '../shared/days';
import { clockOf, minutesIn } from '../shared/hours';

test('reads the ways a person writes a time', () => {
    expect(['1:30', '1.5', '1,5', '90m', '90 min', '1h 30m', '1u30m'].map(minutesIn)).toEqual([90, 90, 90, 90, 90, 90, 90]);
    expect(['2h', '0', '24:00'].map(minutesIn)).toEqual([120, 0, 1440]);
    expect(['', 'soon', '1:75', '-1', '24:01', '1500m'].map(minutesIn)).toEqual([null, null, null, null, null, null]);
    expect(clockOf(605)).toBe('10:05');
});

test('counts days over months and finds the Monday', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(mondayOf('2026-12-27')).toBe('2026-12-21');
    expect(mondayOf('2026-12-21')).toBe('2026-12-21');
    expect(['2026-02-30', '2026-13-01', 'today', null].map(isDay)).toEqual([false, false, false, false]);
});

test('shares out exactly the time that went by', () => {
    const from = new Date(2026, 11, 21, 23, 59, 59).getTime();
    const places = ['a', 'b', 'c'].map((project) => ({ project, branch: null }));
    const spans = shareOut(from, from + 10_000, places);

    expect(spans.reduce((sum, { ms }) => sum + ms, 0)).toBe(10_000);
    expect(new Set(spans.map(({ day }) => day))).toEqual(new Set(['2026-12-21', '2026-12-22']));
});

test('finds the last time a summary was due', () => {
    const friday = { enabled: true, weekday: 5, time: '17:00' };
    const dueAt = (now: Date) => new Date(lastDue(friday, now.getTime()));

    expect(dueAt(new Date(2026, 11, 25, 17))).toEqual(new Date(2026, 11, 25, 17));
    expect(dueAt(new Date(2026, 11, 25, 16, 59))).toEqual(new Date(2026, 11, 18, 17));
    expect(dueAt(new Date(2026, 11, 27, 8))).toEqual(new Date(2026, 11, 25, 17));
});

test('writes a branch that looks like a formula or a table as plain text', () => {
    const row = {
        project: 'shop',
        projectName: 'Shop, "north"',
        branch: '=a|b',
        day: '2026-12-21',
        counted: 60,
        minutes: 90,
        corrected: true,
        running: false
    };
    const words = { title: 'T', day: 'Day', project: 'Project', branch: 'Branch', hours: 'Hours', counted: 'Counted', total: 'Total', noBranch: 'none' };

    expect(csvOf([row], words)).toBe('Day,Project,Branch,Hours,Counted\r\n2026-12-21,"Shop, ""north""",\'=a|b,1:30,1:00\r\n');
    expect(markdownOf([row], words)).toContain('| 2026-12-21 | Shop, "north" | =a\\|b | 1:30 |');
});
