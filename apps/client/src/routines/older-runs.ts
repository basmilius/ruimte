import { isoWeekdayOf, ROUTINE_LIMITS, type RoutineEntry, type RoutineListResult, type RoutineRun } from '@ruimte/contracts';
import { useEffect } from 'react';
import { create } from 'zustand';
import { dayAfter, startOfDay } from '@/routines/days';
import type { MachineRoutines } from '@/routines/routine-list';
import { isLive, type RoutineItem } from '@/routines/rows';
import { endpointKey } from '@/state/keys';
import { machineTransport } from '@/transport';
import { isConnectionError } from '@/transport-api/transport';
import { machineAnswers } from '@/transport/features';
import { useConnections } from '@/transport/status';

/*
 * The runs the list of a machine leaves out, read a week at a time once a person looks at that week. The list has two
 * weeks of them, and of a routine that runs often only the newest.
 */

const LISTED_MS = 14 * 24 * 60 * 60_000;

const WEEK_DAYS = 7;

interface WeekRuns {
    status: 'loading' | 'ready' | 'failed';
    runs: readonly RoutineRun[];
    /* The list as it stood then: a later one may know of runs this week has had since. */
    list: RoutineListResult;
}

const useWeekRuns = create<{ byWeek: Readonly<Record<string, WeekRuns>> }>(() => ({ byWeek: {} }));

interface Week {
    from: number;
    to: number;
}

/* The week a day is in, Monday first whatever the region: it only says what is read in one go. */
export function weekAround(day: string, timeZone: string): Week {
    const [year, month, date] = day.split('-').map(Number);
    const monday = dayAfter(day, 1 - isoWeekdayOf(year!, month!, date!));

    return { from: startOfDay(monday, timeZone), to: startOfDay(dayAfter(monday, WEEK_DAYS), timeZone) };
}

function keyOf(endpointId: string, { from }: Week): string {
    return endpointKey(endpointId, String(from));
}

/* Whether the list may miss runs of the week: it goes too far back, or a routine had more of them than are listed. */
export function listMisses({ routines }: RoutineListResult, { from }: Week, now: number): boolean {
    if (from >= now) {
        return false;
    }

    return from < now - LISTED_MS || routines.some(({ runs }) => runs.length >= ROUTINE_LIMITS.runsListed && runs.at(-1)!.due > from);
}

function put(key: string, week: WeekRuns): void {
    useWeekRuns.setState(({ byWeek }) => ({ byWeek: { ...byWeek, [key]: week } }));
}

async function readWeek(endpointId: string, week: Week, list: RoutineListResult): Promise<void> {
    const key = keyOf(endpointId, week);
    const held = useWeekRuns.getState().byWeek[key];
    // A week that is over has no new runs. One with a run that still goes on or asks something is read again once the list says something changed.
    const settled = held?.status === 'ready' && week.to < Date.now() && !held.runs.some(isLive);
    const current = held !== undefined && (held.list === list || settled);

    if (current || held?.status === 'loading') {
        return;
    }

    put(key, { status: held?.status === 'ready' ? 'ready' : 'loading', runs: held?.runs ?? [], list });

    try {
        const { runs } = await machineTransport(endpointId).request('routine.runs', week);
        put(key, { status: 'ready', runs, list });
    } catch (e) {
        if (!isConnectionError(e)) {
            console.debug('[request] routine.runs failed', e);
        }

        put(key, { status: held?.status === 'ready' ? 'ready' : 'failed', runs: held?.runs ?? [], list });
    }
}

/* Reads the weeks that failed again, as a person asked. */
export function retryOlderRuns(): void {
    useWeekRuns.setState(({ byWeek }) => ({ byWeek: Object.fromEntries(Object.entries(byWeek).filter(([, week]) => week.status !== 'failed')) }));
}

export function forgetOlderRuns(): void {
    useWeekRuns.setState({ byWeek: {} });
}

function mergedRuns(entry: RoutineEntry, older: readonly RoutineRun[]): RoutineRun[] {
    const listed = new Set(entry.runs.map((run) => run.runId));
    const added = older.filter((run) => run.routineId === entry.routine.id && run.projectId === entry.projectId && !listed.has(run.runId));

    return added.length === 0 ? entry.runs : [...entry.runs, ...added].sort((left, right) => right.due - left.due);
}

/* The routines with the older runs read so far. What the list says of a run goes first, since it follows the machine. */
export function useWithOlderRuns(items: readonly RoutineItem[]): RoutineItem[] {
    const byWeek = useWeekRuns((state) => state.byWeek);
    const weeks = Object.entries(byWeek);

    return items.map((item) => {
        const older = weeks.filter(([key]) => key.startsWith(endpointKey(item.endpointId, ''))).flatMap(([, { runs }]) => runs);

        return older.length === 0 ? item : { ...item, entry: { ...item.entry, runs: mergedRuns(item.entry, older) } };
    });
}

interface OlderRunsState {
    loading: boolean;
    failed: boolean;
    /* The machines that hold older runs and cannot give them, since their Ruimte is from before they could. */
    outdated: string[];
}

/* Keeps the weeks of these days read, and says how those of `shown` went. `ahead` has the days a person may pick next. */
export function useOlderRuns(
    machines: readonly MachineRoutines[],
    shown: readonly string[],
    ahead: readonly string[],
    timeZone: string,
    now: number
): OlderRunsState {
    const connections = useConnections();
    const byWeek = useWeekRuns((state) => state.byWeek);
    const weeks = [...new Map([...shown, ...ahead].map((day) => weekAround(day, timeZone)).map((week) => [week.from, week])).values()];
    const shownFrom = new Set(shown.map((day) => weekAround(day, timeZone).from));

    const missed = machines.flatMap(({ endpointId, result }) =>
        weeks
            .filter((week) => listMisses(result, week, now))
            .map((week) => ({ endpointId, result, week, answers: machineAnswers(connections[endpointId], 'routine.runs') }))
    );

    useEffect(() => {
        for (const { endpointId, result, week, answers } of missed) {
            if (answers && connections[endpointId]?.status === 'open') {
                void readWeek(endpointId, week, result);
            }
        }
    });

    const inView = missed.filter(({ week }) => shownFrom.has(week.from));
    const statuses = inView.filter(({ answers }) => answers).map(({ endpointId, week }) => byWeek[keyOf(endpointId, week)]?.status);

    return {
        loading: statuses.includes('loading'),
        failed: statuses.includes('failed'),
        outdated: [...new Set(inView.filter(({ answers }) => !answers).map(({ endpointId }) => endpointId))]
    };
}
