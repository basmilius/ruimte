import { describe, expect, test } from 'bun:test';
import { zonedTime, type RoutineEntry, type RoutineRun } from '@ruimte/contracts';
import { AMS, NOW, routineEntry } from '../../testing/routine-fixtures';
import { awaitingApproval, blocksOf, cellItems, pausedBand, weekOf } from './agenda';

function run(patch: Partial<RoutineRun> & Pick<RoutineRun, 'runId' | 'due' | 'state'>): RoutineRun {
    return { routineId: 'morning', projectId: 'atlas', kind: 'scheduled', at: patch.due, ...patch };
}

// On Sunday too, the day of `NOW`.
function entry(patch: Partial<RoutineEntry> = {}): RoutineEntry {
    const weekdays = routineEntry('morning', 'Morning summary');
    return { ...weekdays, routine: { ...weekdays.routine, schedule: { kind: 'weekly', days: [1, 2, 3, 4, 5, 7], time: '09:00' } }, ...patch };
}

describe('the week', () => {
    test('runs Monday to Sunday on the machine clock, with its ISO number', () => {
        const week = weekOf(NOW, AMS, 0);
        expect(week.days.map((day) => day.date)).toEqual(['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23', '2026-10-24', '2026-10-25']);
        expect(week.number).toBe(43);
        // The Sunday the clocks go back has 25 hours.
        expect(week.days[6]!.end - week.days[6]!.start).toBe(25 * 60 * 60 * 1000);
        expect(weekOf(NOW, AMS, 1).days[0]!.date).toBe('2026-10-26');
    });

    test('a block per run on the day it was due, and the times still to come', () => {
        const week = weekOf(NOW, AMS, 0);
        const monday = zonedTime(2026, 10, 19, 9, 0, AMS);
        const blocks = blocksOf(
            entry({
                runs: [
                    run({ runId: 'thu', due: zonedTime(2026, 10, 22, 9, 0, AMS), state: 'done', waited: true }),
                    run({ runId: 'wed', due: zonedTime(2026, 10, 21, 9, 0, AMS), at: zonedTime(2026, 10, 21, 9, 41, AMS), kind: 'caught-up', state: 'done' }),
                    run({ runId: 'tue', due: zonedTime(2026, 10, 20, 9, 0, AMS), state: 'limit' }),
                    run({ runId: 'fri', due: zonedTime(2026, 10, 23, 9, 0, AMS), state: 'skipped', skipped: 'overlap' }),
                    run({ runId: 'mon', due: monday, state: 'done' })
                ]
            }),
            week,
            zonedTime(2026, 10, 25, 8, 0, AMS),
            AMS
        );
        expect(blocks.map((block) => [block.day, block.look])).toEqual([
            [0, 'done'],
            [1, 'limit'],
            [2, 'caught-up'],
            [3, 'waited'],
            [4, 'skipped'],
            [6, 'next']
        ]);
    });

    test('the week the clocks go back holds every quarter hour of a schedule', () => {
        const week = weekOf(NOW, AMS, 0);
        const quarters = { ...entry(), routine: { ...entry().routine, schedule: { kind: 'cron' as const, expression: '*/15 * * * *' } } };
        const blocks = blocksOf(quarters, week, week.start - 1, 'UTC');

        expect(blocks).toHaveLength(169 * 4);
        expect(blocks.at(-1)!.at).toBe(week.end - 15 * 60 * 1000);
    });

    test('also where they go back two hours, as on Troll', () => {
        const troll = 'Antarctica/Troll';
        const week = weekOf(NOW, troll, 0);
        const quarters = { ...entry(), routine: { ...entry().routine, schedule: { kind: 'cron' as const, expression: '*/15 * * * *' } } };
        const blocks = blocksOf(quarters, week, week.start - 1, 'UTC');

        expect(blocks).toHaveLength(170 * 4);
        expect(blocks.at(-1)!.at).toBe(week.end - 15 * 60 * 1000);
    });

    test('a paused routine hatches its coming times, and one waiting for approval shows none', () => {
        const week = weekOf(NOW, AMS, 1);
        expect(blocksOf(entry({ local: { pausedAt: NOW } }), week, NOW, AMS).map((block) => block.look)).toEqual(Array(6).fill('paused'));
        expect(blocksOf(entry({ approved: false, held: 'outside' }), week, NOW, AMS)).toEqual([]);
    });

    test('a paused routine bands the rest of the week from today, past the days that hold a run', () => {
        const paused = entry({ local: { pausedAt: zonedTime(2026, 10, 13, 10, 0, AMS) } });
        const thisWeek = weekOf(NOW, AMS, 0);
        expect(pausedBand(paused, blocksOf(paused, thisWeek, NOW, AMS), thisWeek, NOW)).toEqual({ from: 6, to: 6 });
        const ranToday = entry({ ...paused, runs: [run({ runId: 'sun', due: zonedTime(2026, 10, 25, 9, 0, AMS), state: 'done' })] });
        expect(pausedBand(ranToday, blocksOf(ranToday, thisWeek, NOW, AMS), thisWeek, NOW)).toBeNull();
        const nextWeek = weekOf(NOW, AMS, 1);
        expect(pausedBand(paused, blocksOf(paused, nextWeek, NOW, AMS), nextWeek, NOW)).toEqual({ from: 0, to: 6 });
        expect(pausedBand(entry(), [], nextWeek, NOW)).toBeNull();
    });

    test('a routine said no to is no longer waiting for approval', () => {
        expect(awaitingApproval([entry({ approved: false, held: 'agent' })])).toHaveLength(1);
        expect(awaitingApproval([entry({ approved: false, held: 'agent', local: { declined: 'digest-morning' } })])).toHaveLength(0);
    });
});

describe('a day of a repeat within a day', () => {
    const hourly = { kind: 'interval' as const, days: [7], every: 60, from: '09:00', to: '17:00' };
    const interval = (runs: RoutineRun[] = []): RoutineEntry => {
        const base = entry({ runs });
        return { ...base, routine: { ...base.routine, schedule: hourly } };
    };
    const sunday = (hour: number): number => zonedTime(2026, 10, 25, hour, 0, AMS);
    const itemsOfToday = (subject: RoutineEntry) => {
        const week = weekOf(NOW, AMS, 0);
        return cellItems(
            blocksOf(subject, week, NOW, AMS).filter((block) => block.day === 6),
            subject.routine.schedule
        );
    };

    test('folds its past runs into one chip and its coming times into another', () => {
        const runs = [9, 10, 11, 12, 13, 14].map((hour) => run({ runId: `r${hour}`, due: sunday(hour), state: hour === 11 ? 'failed' : 'done' }));
        const items = itemsOfToday(interval(runs));
        expect(items.map((item) => item.kind)).toEqual(['runs', 'coming']);
        const [folded, coming] = items;
        expect(folded!.kind === 'runs' && [folded.blocks.length, folded.failed]).toEqual([6, 1]);
        expect(coming!.kind === 'coming' && coming.every !== null && [coming.blocks.map((block) => block.at), coming.every, coming.to]).toEqual([
            [15, 16, 17].map(sunday),
            60,
            '17:00'
        ]);
    });

    test('two series that meet in one day of another clock stay two', () => {
        // From nine to five in Los Angeles is from six in the evening to two at night in Amsterdam.
        const week = weekOf(NOW, AMS, 1);
        const daily = { ...hourly, days: [1, 2, 3, 4, 5, 6, 7] };
        const subject = { ...entry(), routine: { ...entry().routine, schedule: daily } };
        const blocks = blocksOf(subject, week, NOW, 'America/Los_Angeles').filter((block) => block.day === 2);
        const items = cellItems(blocks, daily, 'America/Los_Angeles');

        expect(items.map((item) => item.kind === 'coming' && [item.blocks[0]!.at, item.blocks.at(-1)!.at])).toEqual([
            [zonedTime(2026, 10, 28, 0, 0, AMS), zonedTime(2026, 10, 28, 1, 0, AMS)],
            [zonedTime(2026, 10, 28, 17, 0, AMS), zonedTime(2026, 10, 28, 23, 0, AMS)]
        ]);
    });

    test('two series stay two where the pause between them is shorter than the step', () => {
        // Every five hours from midnight ends at eight in the evening, four hours before the next.
        const la = 'America/Los_Angeles';
        const schedule = { ...hourly, days: [1, 2, 3, 4, 5, 6, 7], every: 300, from: '00:00', to: '23:00' };
        const coming = [10, 15, 20].map((hour) => zonedTime(2026, 10, 27, hour, 0, la)).concat([0, 5].map((hour) => zonedTime(2026, 10, 28, hour, 0, la)));
        const items = cellItems(
            coming.map((at) => ({ key: `next-${at}`, day: 2, at, look: 'next' as const, run: null })),
            schedule,
            la
        );

        expect(items.map((item) => item.kind === 'coming' && item.blocks.length)).toEqual([3, 2]);
    });

    test('a clock change within the day leaves a series whole', () => {
        const la = 'America/Los_Angeles';
        const count = (every: number, month: number, day: number): unknown[] => {
            const schedule = { ...hourly, days: [7], every, from: '00:00', to: '08:00' };
            const week = weekOf(zonedTime(2026, month, day, 12, 0, AMS), AMS, 0);
            const subject = { ...entry(), routine: { ...entry().routine, schedule } };
            const blocks = blocksOf(subject, week, week.start - 1, la).filter((block) => block.day === 6);

            return cellItems(blocks, schedule, la).map((item) => item.kind === 'coming' && item.blocks.length === blocks.length);
        };

        expect(count(30, 11, 1)).toEqual([true]);
        expect(count(120, 11, 1)).toEqual([true]);
        expect(count(30, 3, 8)).toEqual([true]);
        expect(count(120, 3, 8)).toEqual([true]);
    });

    test('a repeat around the clock goes on past midnight as one', () => {
        const la = 'America/Los_Angeles';
        const schedule = { ...hourly, days: [1, 2, 3, 4, 5, 6, 7], from: '00:00', to: '23:00' };
        const subject = { ...entry(), routine: { ...entry().routine, schedule } };
        const blocks = blocksOf(subject, weekOf(NOW, AMS, 1), NOW, la).filter((block) => block.day === 2);

        expect(cellItems(blocks, schedule, la)).toHaveLength(1);
    });

    test('a cron folds its coming times the same way, without a step', () => {
        const base = entry();
        const subject = { ...base, routine: { ...base.routine, schedule: { kind: 'cron' as const, expression: '0 9,15,16,17 * * *' } } };
        const items = itemsOfToday(subject);
        expect(items.map((item) => item.kind)).toEqual(['coming']);
        expect(items[0]!.kind === 'coming' && [items[0]!.blocks.map((block) => block.at), items[0]!.every]).toEqual([[15, 16, 17].map(sunday), null]);
    });

    test('keeps a run that needs a person or still goes on as a block of its own', () => {
        const runs = [9, 10, 11, 12, 13].map((hour) => run({ runId: `r${hour}`, due: sunday(hour), state: 'done' }));
        runs.push(run({ runId: 'r14', due: sunday(14), state: 'needs-you' }));
        const items = itemsOfToday(interval(runs));
        expect(items.map((item) => (item.kind === 'block' ? item.block.look : item.kind))).toEqual(['runs', 'waiting', 'coming']);
    });

    test('shows up to two runs and a last coming time as blocks', () => {
        const late = { ...hourly, from: '13:00', to: '15:00' };
        const subject = interval([run({ runId: 'r13', due: sunday(13), state: 'done' }), run({ runId: 'r14', due: sunday(14), state: 'done' })]);
        const items = itemsOfToday({ ...subject, routine: { ...subject.routine, schedule: late } });
        expect(items.map((item) => (item.kind === 'block' ? item.block.look : item.kind))).toEqual(['done', 'done', 'next']);
    });

    test('a weekly routine run by hand many times keeps its coming time a block', () => {
        const runs = [9, 10, 11].map((hour) => run({ runId: `m${hour}`, due: sunday(hour), state: 'done', kind: 'manual' }));
        const subject = entry({ runs, routine: { ...entry().routine, schedule: { kind: 'weekly', days: [7], time: '18:00' } } });
        expect(itemsOfToday(subject).map((item) => (item.kind === 'block' ? item.block.look : item.kind))).toEqual(['runs', 'next']);
    });
});
