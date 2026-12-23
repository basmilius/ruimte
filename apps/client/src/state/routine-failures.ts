import type { RoutineEntry, RoutineRun } from '@ruimte/contracts';
import { z } from 'zod';
import { create } from 'zustand';
import { storedJson } from '@/state/stored-json';

/*
 * The failed run of each routine this person has looked at, by machine and routine: this client's, kept
 * across reloads. A machine that is not in it yet has everything that failed so far counted as seen.
 */

export const ROUTINE_FAILURES_KEY = 'ruimte.routineFailuresSeen';

type Seen = Readonly<Record<string, Readonly<Record<string, string>>>>;

type RoutineName = Pick<RoutineEntry, 'projectId' | 'routine'>;

const stored = storedJson<Seen>(ROUTINE_FAILURES_KEY, z.record(z.string(), z.record(z.string(), z.string())));

export const useRoutineFailures = create<{ seen: Seen }>(() => ({ seen: stored.read() ?? {} }));

function keyOf({ projectId, routine }: RoutineName): string {
    return `${projectId}/${routine.id}`;
}

function write(seen: Seen): void {
    useRoutineFailures.setState({ seen });
    stored.write(seen);
}

export function reloadRoutineFailures(): void {
    useRoutineFailures.setState({ seen: stored.read() ?? {} });
}

/* The run a routine failed at, null once a later one succeeded. A run that still goes on says nothing yet. */
export function lastFailure(entry: RoutineEntry): RoutineRun | null {
    const finished = entry.runs.find((run) => run.state === 'done' || run.state === 'failed');

    return finished?.state === 'failed' ? finished : null;
}

/* Called with every list a machine answers. Only the first one counts, so old failures do not all show up at once. */
export function startRoutineFailures(endpointId: string, entries: readonly RoutineEntry[]): void {
    const { seen } = useRoutineFailures.getState();

    if (seen[endpointId] !== undefined) {
        return;
    }

    const failed = entries.flatMap((entry) => {
        const run = lastFailure(entry);

        return run === null ? [] : [[keyOf(entry), run.runId]];
    });

    write({ ...seen, [endpointId]: Object.fromEntries(failed) as Record<string, string> });
}

export function markFailureSeen(endpointId: string, entry: RoutineEntry): void {
    const run = lastFailure(entry);
    const { seen } = useRoutineFailures.getState();

    if (run !== null && seen[endpointId]?.[keyOf(entry)] !== run.runId) {
        write({ ...seen, [endpointId]: { ...seen[endpointId], [keyOf(entry)]: run.runId } });
    }
}

export function forgetRoutineFailures(endpointId: string): void {
    const { [endpointId]: _gone, ...seen } = useRoutineFailures.getState().seen;
    write(seen);
}

/* The routines whose last finished run failed without this person having looked at it, the newest failure first. */
export function useUnseenFailures(endpointId: string, entries: readonly RoutineEntry[]): Array<{ entry: RoutineEntry; run: RoutineRun }> {
    const seen = useRoutineFailures((state) => state.seen[endpointId]);

    if (seen === undefined) {
        return [];
    }

    return entries
        .flatMap((entry) => {
            const run = lastFailure(entry);

            return run === null || seen[keyOf(entry)] === run.runId ? [] : [{ entry, run }];
        })
        .sort((left, right) => right.run.at - left.run.at);
}
