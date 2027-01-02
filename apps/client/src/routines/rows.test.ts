import { describe, expect, test } from 'bun:test';
import { formatClock } from '@adecore/ui/format';
import { zonedTime, type RoutineEntry, type RoutineRun, type RoutineSchedule } from '@ruimte/contracts';
import { weekdayClock } from '@/routines/words';
import { AMS, NOW, routineEntry, routineRun } from '../../testing/routine-fixtures';
import { dayMarks, dayRows, itemsOf, nextSections, resultSections, type RoutineItem, type RoutineRow } from './rows';

const CLOCK = { now: NOW, timeZone: AMS };
const TODAY = '2026-10-25';

const HOURLY: RoutineSchedule = { kind: 'interval', days: [1, 2, 3, 4, 5, 6, 7], every: 60, from: '09:00', to: '17:00' };

function sunday(hour: number): number {
    return zonedTime(2026, 10, 25, hour, 0, AMS);
}

function runAt(runId: string, hour: number, patch: Partial<RoutineRun> & Pick<RoutineRun, 'state'>): RoutineRun {
    return routineRun(runId, 25, { due: sunday(hour), at: sunday(hour), ...patch });
}

function scheduled(entry: RoutineEntry, schedule: RoutineSchedule): RoutineEntry {
    return { ...entry, routine: { ...entry.routine, schedule } };
}

function items(...entries: RoutineEntry[]): RoutineItem[] {
    return itemsOf([{ endpointId: 'mac', result: { routines: entries, revs: { 'project-atlas': 4 }, timeZone: AMS } }], null);
}

function titles(rows: readonly RoutineRow[]): string[] {
    return rows.map(({ entry }) => entry.routine.title);
}

function textOf({ detail }: RoutineRow): string | null {
    return detail?.kind === 'text' ? detail.text : null;
}

function sections(...entries: RoutineEntry[]): Record<string, string[]> {
    return Object.fromEntries(nextSections(items(...entries), () => ({}), CLOCK).map(({ id, rows }) => [id, titles(rows)]));
}

describe('what comes next', () => {
    test('has what waits for a person first, then the days in order, and what runs no more last', () => {
        expect(
            sections(
                routineEntry('paused', 'Paused', { local: { pausedAt: NOW } }),
                routineEntry('friday', 'Friday', { next: zonedTime(2026, 10, 30, 9, 0, AMS) }),
                routineEntry('monday', 'Monday'),
                routineEntry('evening', 'Evening', { next: sunday(18) }),
                routineEntry('running', 'Running', { runs: [runAt('r', 14, { state: 'running' })] }),
                routineEntry('failed', 'Failed', { runs: [runAt('f', 9, { state: 'failed', exitCode: 1 })] }),
                routineEntry('held', 'Held', { approved: false, held: 'agent', next: null }),
                routineEntry('asks', 'Asks', { runs: [runAt('a', 9, { state: 'needs-you' })] }),
                routineEntry('denied', 'Denied', { approved: false, held: 'agent', next: null, local: { declined: 'digest-denied' } })
            )
        ).toEqual({
            needs: ['Asks', 'Held', 'Failed'],
            today: ['Running', 'Evening'],
            tomorrow: ['Monday'],
            later: ['Friday'],
            off: ['Paused', 'Denied']
        });
    });

    test('asks for nothing once a person saw the failure, or runs the routine again', () => {
        const failure = runAt('f', 9, { state: 'failed', exitCode: 1 });
        const again = routineEntry('again', 'Again', { runs: [runAt('r', 14, { state: 'running' }), failure] });
        const seen = nextSections(items(routineEntry('morning', 'Morning', { runs: [failure] })), () => ({ 'project-atlas/morning': 'f' }), CLOCK);

        expect(seen.map(({ id }) => id)).not.toContain('needs');
        expect(sections(again)).toEqual({ today: ['Again'] });
    });

    test('says how often a routine still runs today, and the day of one that waits longer', () => {
        const [today, later] = nextSections(
            items(
                scheduled(routineEntry('hourly', 'Hourly', { next: sunday(15) }), HOURLY),
                routineEntry('friday', 'Friday', { next: zonedTime(2026, 10, 30, 9, 0, AMS) })
            ),
            () => ({}),
            CLOCK
        );

        expect(textOf(today!.rows[0]!)).toBe(`Every hour until ${formatClock(sunday(17), AMS)}`);
        expect(later!.rows[0]!.time).toBe(weekdayClock(zonedTime(2026, 10, 30, 9, 0, AMS), AMS));
    });
});

describe('a day of the week', () => {
    test('has a row per run on the day it was due, and what is still to come after it', () => {
        const missed = routineRun('wed', 21, { state: 'done', kind: 'caught-up', at: zonedTime(2026, 10, 22, 8, 12, AMS) });
        const daily = scheduled(routineEntry('late', 'Late', { runs: [runAt('sun', 9, { state: 'done' }), missed] }), {
            kind: 'weekly',
            days: [1, 2, 3, 4, 5, 6, 7],
            time: '18:00'
        });

        expect(dayRows(items(daily), TODAY, CLOCK).map(({ at, moment }) => [at, moment])).toEqual([
            [sunday(9), { runId: 'sun' }],
            [sunday(18), 'next']
        ]);
        expect(dayRows(items(daily), '2026-10-21', CLOCK).map(({ moment }) => moment)).toEqual([{ runId: 'wed' }]);
        expect(dayRows(items(daily), '2026-10-22', CLOCK)).toEqual([]);
    });

    test('has one row for a time whose run has started, also while the clock here is still before it', () => {
        const started = scheduled(routineEntry('late', 'Late', { runs: [runAt('now', 18, { state: 'running', endedAt: undefined })] }), {
            kind: 'weekly',
            days: [7],
            time: '18:00'
        });

        expect(dayRows(items(started), TODAY, CLOCK).map(({ moment }) => moment)).toEqual([{ runId: 'now' }]);
    });

    test('folds many runs into one row that opens the one that failed, and keeps one that asks apart', () => {
        const runs = [
            runAt('r14', 14, { state: 'needs-you' }),
            ...[13, 12, 11, 10].map((hour) => runAt(`r${hour}`, hour, { state: hour === 11 ? 'failed' : 'done' }))
        ];
        const rows = dayRows(items(scheduled(routineEntry('hourly', 'Hourly', { runs }), HOURLY)), TODAY, CLOCK);

        expect(rows.map(({ detail }) => detail?.kind)).toEqual(['failures', 'question', 'text']);
        expect(rows[0]).toMatchObject({ detail: { text: '4 runs', failed: '1 failed' }, moment: { runId: 'r11' } });
        expect(rows[2]!.at).toBe(sunday(15));
    });

    test('leaves the coming times of a paused routine out, and mutes those of one that waits for approval', () => {
        const monday = '2026-10-26';

        expect(dayRows(items(routineEntry('paused', 'Paused', { local: { pausedAt: NOW } })), monday, CLOCK)).toEqual([]);
        expect(dayRows(items(routineEntry('held', 'Held', { approved: false, held: 'outside', next: null })), monday, CLOCK)).toMatchObject([
            { muted: true, detail: { text: 'Waits for your approval' } }
        ]);
    });

    test('has every quarter of an hour of a machine whose clock stays, in the night the clocks go back here', () => {
        const quarters = scheduled(routineEntry('quarters', 'Quarters'), { kind: 'cron', expression: '*/15 * * * *' });
        const before = { now: zonedTime(2026, 10, 24, 12, 0, AMS), timeZone: AMS };
        const [row] = dayRows(
            items(quarters).map((item) => ({ ...item, machineZone: 'UTC' })),
            TODAY,
            before
        );

        expect(textOf(row!)).toBe(`100 more until ${formatClock(zonedTime(2026, 10, 25, 23, 45, AMS), AMS)}`);
    });

    test('is marked for what waits for the person before what failed', () => {
        const marks = dayMarks(
            items(
                routineEntry('a', 'A', { runs: [runAt('f', 9, { state: 'failed', exitCode: 1 }), routineRun('thu', 22, { state: 'failed', exitCode: 1 })] }),
                routineEntry('b', 'B', { runs: [runAt('q', 9, { state: 'needs-you' }), routineRun('wed', 21, { state: 'done' })] })
            ),
            AMS
        );

        expect(Object.entries(marks).map(([day, { tone }]) => [day, tone])).toEqual([
            [TODAY, 'needsYou'],
            ['2026-10-22', 'error']
        ]);
    });
});

test('the results of seven days are one row per routine and day, newest first, without runs that left nothing to read', () => {
    const delivered = (runId: string, day: number, hour: number): RoutineRun =>
        routineRun(runId, day, { state: 'done', versionId: `v-${runId}`, at: zonedTime(2026, 10, day, hour, 0, AMS) });
    const found = resultSections(
        items(
            routineEntry('a', 'A', {
                runs: [delivered('a2', 25, 12), delivered('a1', 25, 9), routineRun('a0', 24, { state: 'done' }), delivered('old', 18, 9)]
            }),
            routineEntry('b', 'B', { runs: [runAt('b1', 13, { state: 'failed', exitCode: 1 }), delivered('b0', 19, 9)] })
        ),
        CLOCK
    );

    expect(found.map(({ id, rows }) => [id, rows.map(({ run, more }) => [run.runId, more])])).toEqual([
        [
            TODAY,
            [
                ['b1', 0],
                ['a2', 1]
            ]
        ],
        ['2026-10-19', [['b0', 0]]]
    ]);
});
