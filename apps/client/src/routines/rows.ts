import { formatClock, formatDateTime } from '@adecore/ui/format';
import { dueTimesBetween, isDeclined, isScheduled, type RoutineEntry, type RoutineRun } from '@ruimte/contracts';
import i18next from 'i18next';
import { dayAfter, dayOf, startOfDay } from '@/routines/days';
import type { MachineRoutines } from '@/routines/routine-list';
import { awaitsApproval, lookOfRun } from '@/routines/run-looks';
import { dayWords, everyWords, runWords, weekdayClock } from '@/routines/words';
import { endpointKey } from '@/state/keys';
import { lastFailure, runsNow, seesFailure, type SeenFailures } from '@/state/routine-failures';
import type { RoutineMoment } from '@/state/routines-panel';

/*
 * What the Routines panel lists, as data: the component only draws it. The order of the rows is also the order a
 * person steps through with the arrow keys and from one routine to the next.
 */

/* Every quarter hour of the longest day, the most a schedule can be due in one. */
const DAY_TIMES_MAX = 27 * 4;

const WEEK_MS = 7 * 24 * 60 * 60_000;

/* The days back the results go, today included. */
export const RESULT_DAYS = 7;

/* The runs of one routine on one day that get a row each; more of them are one row. */
const RUNS_APART = 2;

export interface RoutineItem {
    endpointId: string;
    entry: RoutineEntry;
    /* The revision of the routine's project the entry was read at. */
    rev: number;
    /* Of its machine, which its schedule is written in. */
    machineZone: string;
}

type RowDetail =
    | { kind: 'text'; text: string }
    /* `failed` stands out in the color of a failure. */
    | { kind: 'failures'; text: string; failed: string }
    /* What a waiting run asks, which only its chat knows. */
    | { kind: 'question'; run: RoutineRun }
    /* What a run delivered, which is read once the row is in view. */
    | { kind: 'result'; run: RoutineRun; before?: string };

export interface RoutineRow extends RoutineItem {
    key: string;
    /* When it was or will be, which a list is in the order of. */
    at: number;
    time: string;
    icon: 'kind' | 'needs' | 'failed' | 'running';
    detail: RowDetail | null;
    moment: RoutineMoment;
    muted: boolean;
}

export interface RowSection {
    id: string;
    title: string;
    /* Waits for the person, which its heading marks. */
    urgent?: boolean;
    rows: RoutineRow[];
}

export interface ResultRow extends RoutineRow {
    run: RoutineRun;
    /* The results the routine had that day besides this one. */
    more: number;
}

/* The clock the rows are written in, and the moment it is. */
export interface RowClock {
    now: number;
    timeZone: string;
}

type Need = { kind: 'waiting' | 'failed'; run: RoutineRun } | { kind: 'held' };

const NEED_ORDER: readonly Need['kind'][] = ['waiting', 'held', 'failed'];

function words(key: string, values?: Record<string, string | number>): string {
    return i18next.t(`routines:${key}`, values ?? {});
}

function capitalized(text: string): string {
    return text.slice(0, 1).toUpperCase() + text.slice(1);
}

export function itemsOf(machines: readonly MachineRoutines[], projectId: string | null): RoutineItem[] {
    return machines.flatMap(({ endpointId, result }) =>
        result.routines
            .filter((entry) => projectId === null || entry.projectId === projectId)
            .map((entry) => ({ endpointId, entry, rev: result.revs[entry.projectId] ?? 0, machineZone: result.timeZone }))
    );
}

export function routineKey({ endpointId, entry }: Pick<RoutineItem, 'endpointId' | 'entry'>): string {
    return `${endpointKey(endpointId, entry.projectId)}/${entry.routine.id}`;
}

/* The run a routine stands at: its newest one that did start. */
export function newestRun(entry: RoutineEntry): RoutineRun | null {
    return entry.runs.find((run) => run.state !== 'skipped') ?? null;
}

export function goesOn(run: RoutineRun | null): boolean {
    return run !== null && lookOfRun(run) === 'running';
}

/* Whether a run is not over: it works, asks something or waits for its limit. */
export function isLive(run: RoutineRun): boolean {
    return ['running', 'waiting', 'limit'].includes(lookOfRun(run));
}

/* What a routine wants from this person, or null. A failure they looked at, and one they run again, asks nothing. */
export function needOf(entry: RoutineEntry, seen: SeenFailures): Need | null {
    const waiting = entry.runs.find((run) => run.state === 'needs-you');

    if (waiting !== undefined) {
        return { kind: 'waiting', run: waiting };
    }

    if (awaitsApproval(entry)) {
        return { kind: 'held' };
    }

    const failure = lastFailure(entry);

    return failure === null || seesFailure(entry, seen) || runsNow(entry) ? null : { kind: 'failed', run: failure };
}

/* `14:30` today, `Fri 16:00` within a week, else the day. */
export function momentWords(at: number, { now, timeZone }: RowClock): string {
    if (dayOf(at, timeZone) === dayOf(now, timeZone)) {
        return formatClock(at, timeZone);
    }

    return Math.abs(at - now) < WEEK_MS ? weekdayClock(at, timeZone) : formatDateTime(at, { day: 'numeric', month: 'short', timeZone });
}

/* `Today`, `Yesterday` and `Tomorrow`, or the day itself. */
export function dayTitle(day: string, { now, timeZone }: RowClock): string {
    const today = dayOf(now, timeZone);

    switch (day) {
        case today:
            return words('day.today');
        case dayAfter(today, -1):
            return words('day.yesterday');
        case dayAfter(today, 1):
            return words('day.tomorrow');
        default:
            return dayWords(startOfDay(day, timeZone), timeZone);
    }
}

/* The times of the day still to come, whether or not the routine may run. One that has its run already is not, though the clock here is a minute behind. */
function comingOn({ entry, machineZone }: RoutineItem, day: string, { now, timeZone }: RowClock): number[] {
    const start = startOfDay(day, timeZone);
    const end = startOfDay(dayAfter(day, 1), timeZone);

    if (end <= now) {
        return [];
    }

    const ran = new Set(entry.runs.map((run) => run.due));

    return dueTimesBetween(entry.routine.schedule, Math.max(now, start - 1), end - 1, machineZone, DAY_TIMES_MAX).filter((at) => !ran.has(at));
}

/* `Every hour until 18:00`, for a routine due more than twice on a day. */
function repeatWords(entry: RoutineEntry, due: readonly number[], timeZone: string): string | null {
    const last = due.at(-1);

    if (last === undefined || due.length <= RUNS_APART) {
        return null;
    }

    const to = formatClock(last, timeZone);
    const { schedule } = entry.routine;

    return schedule.kind === 'interval'
        ? words('chip.coming', { every: capitalized(everyWords(schedule.every)), to })
        : words('chip.comingCount', { count: due.length, to });
}

function needRow(item: RoutineItem, need: Need, clock: RowClock): RoutineRow {
    const row = { ...item, key: `next/${routineKey(item)}`, muted: false };

    if (need.kind === 'held') {
        return { ...row, at: 0, time: words('panel.new'), icon: 'needs', detail: { kind: 'text', text: words('panel.wantsApproval') }, moment: 'next' };
    }

    const { run } = need;

    return {
        ...row,
        at: run.at,
        time: momentWords(run.at, clock),
        icon: need.kind === 'waiting' ? 'needs' : 'failed',
        detail: need.kind === 'waiting' ? { kind: 'question', run } : { kind: 'result', run },
        moment: { runId: run.runId }
    };
}

/* When a routine goes on by itself; null for one that is paused, was declined or has no time left. */
function nextAt({ entry }: RoutineItem, now: number): number | null {
    const run = newestRun(entry);

    if (goesOn(run)) {
        return now;
    }

    if (run?.state === 'limit') {
        return Math.max(now, run.limitUntil ?? now);
    }

    return entry.local.pausedAt === undefined && !isDeclined(entry) ? entry.next : null;
}

function resultDetail(entry: RoutineEntry): RowDetail {
    const run = entry.runs.find((candidate) => candidate.versionId !== undefined) ?? newestRun(entry);

    return run === null ? { kind: 'text', text: words('panel.noRunsYet') } : { kind: 'result', run };
}

function comingRow(item: RoutineItem, at: number, clock: RowClock): RoutineRow {
    const { entry } = item;
    const { now, timeZone } = clock;
    const run = newestRun(entry);
    const row = { ...item, key: `next/${routineKey(item)}`, at, icon: 'kind' as const, moment: 'newest' as const, muted: false };

    if (run !== null && goesOn(run)) {
        return { ...row, icon: 'running', time: words('panel.now'), detail: { kind: 'text', text: runWords(run, timeZone) } };
    }

    if (run?.state === 'limit') {
        return { ...row, time: momentWords(at, clock), detail: { kind: 'text', text: words('panel.afterLimit') } };
    }

    const today = dayOf(now, timeZone);
    const repeat = dayOf(at, timeZone) === today ? repeatWords(entry, comingOn(item, today, clock), timeZone) : null;
    const tomorrow = dayOf(at, timeZone) === dayAfter(today, 1);

    return {
        ...row,
        time: tomorrow ? formatClock(at, timeZone) : momentWords(at, clock),
        detail: repeat === null ? resultDetail(entry) : { kind: 'text', text: repeat }
    };
}

function offRow(item: RoutineItem): RoutineRow {
    const { entry } = item;
    const state = isDeclined(entry) ? 'declined' : entry.local.pausedAt !== undefined ? 'paused' : 'ended';

    return {
        ...item,
        key: `next/${routineKey(item)}`,
        at: 0,
        time: words(`row.${state}`),
        icon: 'kind',
        detail: null,
        moment: isDeclined(entry) ? 'next' : 'newest',
        muted: true
    };
}

/*
 * What waits for the person, what runs next, and what runs no more. `inScope` leaves out a routine of another project,
 * except where it waits for the person: the dot on the clock counts those too, so the list has to explain it.
 */
export function nextSections(
    items: readonly RoutineItem[],
    seenOf: (endpointId: string) => SeenFailures,
    clock: RowClock,
    inScope: (item: RoutineItem) => boolean = () => true
): RowSection[] {
    const needs: { need: Need; row: RoutineRow }[] = [];
    const coming: RoutineRow[] = [];
    const off: RoutineRow[] = [];

    for (const item of items) {
        const need = needOf(item.entry, seenOf(item.endpointId));
        const at = nextAt(item, clock.now);

        if (need !== null) {
            needs.push({ need, row: needRow(item, need, clock) });
        } else if (!inScope(item)) {
            continue;
        } else if (at !== null) {
            coming.push(comingRow(item, at, clock));
        } else {
            off.push(offRow(item));
        }
    }

    needs.sort((left, right) => NEED_ORDER.indexOf(left.need.kind) - NEED_ORDER.indexOf(right.need.kind) || right.row.at - left.row.at);
    coming.sort((left, right) => left.at - right.at);
    const today = dayOf(clock.now, clock.timeZone);
    const tomorrow = dayAfter(today, 1);
    const dayOfRow = ({ at }: RoutineRow): string => dayOf(at, clock.timeZone);

    const sections: RowSection[] = [
        { id: 'needs', title: words('panel.needsYou'), urgent: true, rows: needs.map(({ row }) => row) },
        { id: 'today', title: words('day.today'), rows: coming.filter((row) => dayOfRow(row) <= today) },
        { id: 'tomorrow', title: words('day.tomorrow'), rows: coming.filter((row) => dayOfRow(row) === tomorrow) },
        { id: 'later', title: words('panel.later'), rows: coming.filter((row) => dayOfRow(row) > tomorrow) },
        { id: 'off', title: words('panel.off'), rows: off }
    ];

    return sections.filter(({ rows }) => rows.length > 0);
}

/* The runs of a day that did start, newest first. A run counts on the day it was due, so one made up for stays on the morning it missed. */
function runsOn(entry: RoutineEntry, day: string, timeZone: string): RoutineRun[] {
    return entry.runs.filter((run) => run.state !== 'skipped' && dayOf(run.due, timeZone) === day);
}

function runRow(item: RoutineItem, run: RoutineRun, timeZone: string): RoutineRow {
    const look = lookOfRun(run);

    return {
        ...item,
        key: `week/${routineKey(item)}/${run.runId}`,
        at: run.due,
        time: formatClock(run.due, timeZone),
        icon: look === 'waiting' ? 'needs' : look === 'running' ? 'running' : look === 'failed' ? 'failed' : 'kind',
        detail:
            look === 'waiting'
                ? { kind: 'question', run }
                : look === 'running' || look === 'limit'
                  ? { kind: 'text', text: runWords(run, timeZone) }
                  : { kind: 'result', run },
        moment: { runId: run.runId },
        muted: false
    };
}

function foldedRow(item: RoutineItem, runs: readonly RoutineRun[], timeZone: string): RoutineRow {
    const failed = runs.filter((run) => lookOfRun(run) === 'failed');
    const shown = failed[0] ?? runs[0]!;
    const count = words('chip.runs', { count: runs.length });

    return {
        ...runRow(item, runs[0]!, timeZone),
        // One row for the day, which stays the same one as its runs add up.
        key: `week/${routineKey(item)}/runs`,
        icon: 'kind',
        detail:
            failed.length > 0
                ? { kind: 'failures', text: count, failed: words('panel.failedCount', { count: failed.length }) }
                : { kind: 'result', run: shown, before: count },
        moment: { runId: shown.runId }
    };
}

/* One day in order of time: what ran, and what is still to come. */
export function dayRows(items: readonly RoutineItem[], day: string, clock: RowClock): RoutineRow[] {
    const { now, timeZone } = clock;
    const rows: RoutineRow[] = [];

    for (const item of items) {
        const { entry } = item;

        if (isDeclined(entry)) {
            continue;
        }

        const key = `week/${routineKey(item)}`;
        const runs = runsOn(entry, day, timeZone);

        // A run that asks for the person or still goes on keeps a row of its own, however many there are.
        const quiet = runs.filter((run) => !isLive(run));

        if (quiet.length > RUNS_APART) {
            rows.push(foldedRow(item, quiet, timeZone), ...runs.filter(isLive).map((run) => runRow(item, run, timeZone)));
        } else {
            rows.push(...runs.map((run) => runRow(item, run, timeZone)));
        }

        const coming = { ...item, icon: 'kind' as const, moment: 'next' as const, muted: false };
        const held = awaitsApproval(entry);

        if (held && entry.madeBy !== undefined && dayOf(entry.madeBy.at, timeZone) === day) {
            rows.push({
                ...coming,
                key: `${key}/held`,
                at: entry.madeBy.at,
                time: formatClock(entry.madeBy.at, timeZone),
                icon: 'needs',
                detail: { kind: 'text', text: words('panel.newWantsApproval') }
            });
        }

        const newest = newestRun(entry);

        if (newest?.state === 'limit' && newest.limitUntil !== undefined && newest.limitUntil > now && dayOf(newest.limitUntil, timeZone) === day) {
            rows.push({
                ...coming,
                key: `${key}/limit`,
                at: newest.limitUntil,
                time: formatClock(newest.limitUntil, timeZone),
                detail: { kind: 'text', text: words('panel.resumes') },
                moment: { runId: newest.runId }
            });
        }

        if (entry.local.pausedAt !== undefined || (!held && !isScheduled(entry))) {
            continue;
        }

        const due = comingOn(item, day, clock);
        const repeat = repeatWords(entry, due, timeZone);

        for (const at of repeat === null ? due : due.slice(0, 1)) {
            rows.push({
                ...coming,
                key: `${key}/${at}`,
                at,
                time: formatClock(at, timeZone),
                detail: { kind: 'text', text: held ? words('panel.waitsForApproval') : (repeat ?? whatLine(entry)) },
                muted: held
            });
        }
    }

    return rows.sort((left, right) => left.at - right.at);
}

/* What a routine runs, on one line: its prompt, its command or its launch. */
export function whatLine({ routine }: RoutineEntry): string {
    const text = routine.kind === 'agent' ? routine.prompt : routine.kind === 'command' ? routine.command : routine.launchId;

    return text.trim().split('\n')[0] ?? '';
}

export interface RoutineDayMark {
    tone: 'needsYou' | 'error';
    label: string;
}

/* The days that want attention, one mark each: what waits for the person goes before what failed. */
export function dayMarks(items: readonly RoutineItem[], timeZone: string): Record<string, RoutineDayMark> {
    const marks: Record<string, RoutineDayMark> = {};

    const mark = (at: number, tone: RoutineDayMark['tone']): void => {
        const day = dayOf(at, timeZone);

        if (marks[day]?.tone !== 'needsYou') {
            marks[day] = { tone, label: words(tone === 'needsYou' ? 'panel.dayWaits' : 'panel.dayFailed') };
        }
    };

    for (const { entry } of items) {
        if (isDeclined(entry)) {
            continue;
        }

        if (awaitsApproval(entry) && entry.madeBy !== undefined) {
            mark(entry.madeBy.at, 'needsYou');
        }

        for (const run of entry.runs) {
            const look = lookOfRun(run);

            if (look === 'waiting') {
                mark(run.due, 'needsYou');
            } else if (look === 'failed') {
                mark(run.due, 'error');
            }
        }
    }

    return marks;
}

/* Whether a run has something to read: what it delivered, why it failed or what it asks. */
function hasResult(run: RoutineRun): boolean {
    return run.versionId !== undefined || ['waiting', 'failed'].includes(lookOfRun(run));
}

/* What the routines delivered in the last days, one entry per routine and day. */
export function resultSections(items: readonly RoutineItem[], clock: RowClock): (Omit<RowSection, 'rows'> & { rows: ResultRow[] })[] {
    const { now, timeZone } = clock;
    const today = dayOf(now, timeZone);
    const sections: (Omit<RowSection, 'rows'> & { rows: ResultRow[] })[] = [];

    for (let back = 0; back < RESULT_DAYS; back++) {
        const day = dayAfter(today, -back);

        const rows = items.flatMap((item): ResultRow[] => {
            const runs = isDeclined(item.entry) ? [] : item.entry.runs.filter((run) => hasResult(run) && dayOf(run.at, timeZone) === day);
            const run = runs[0];

            if (run === undefined) {
                return [];
            }

            return [
                {
                    ...runRow(item, run, timeZone),
                    key: `results/${routineKey(item)}/${day}`,
                    at: run.at,
                    time: formatClock(run.at, timeZone),
                    run,
                    more: runs.length - 1
                }
            ];
        });

        if (rows.length > 0) {
            sections.push({ id: day, title: dayTitle(day, clock), rows: rows.sort((left, right) => right.at - left.at) });
        }
    }

    return sections;
}
