import { isDeclined, type RoutineEntry, type RoutineRun } from '@ruimte/contracts';

/* What the mark of a run says about it. `next` is a time still to come, which has no run yet. */
export type RunLook = 'done' | 'waited' | 'caught-up' | 'limit' | 'skipped' | 'stopped' | 'paused' | 'next' | 'running' | 'waiting' | 'failed';

export function lookOfRun(run: RoutineRun): RunLook {
    switch (run.state) {
        case 'skipped':
            return run.skipped === 'paused' ? 'paused' : 'skipped';
        case 'limit':
            return 'limit';
        case 'needs-you':
            return 'waiting';
        case 'starting':
        case 'running':
            return 'running';
        case 'failed':
            return run.stopped === true ? 'stopped' : 'failed';
        case 'done':
            if (run.waited === true) {
                return 'waited';
            }

            return run.kind === 'caught-up' ? 'caught-up' : 'done';
    }
}

export function awaitsApproval(entry: RoutineEntry): boolean {
    return entry.held !== undefined && !isDeclined(entry);
}

export function awaitingApproval(entries: readonly RoutineEntry[]): RoutineEntry[] {
    return entries.filter(awaitsApproval);
}

export function runsWaiting(entries: readonly RoutineEntry[]): Array<{ entry: RoutineEntry; run: RoutineRun }> {
    return entries
        .flatMap((entry) => entry.runs.filter((run) => run.state === 'needs-you').map((run) => ({ entry, run })))
        .sort((left, right) => right.run.at - left.run.at);
}
