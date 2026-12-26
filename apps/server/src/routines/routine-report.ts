import type { RoutineEntry, RoutineListResult } from '@ruimte/contracts';
import { field } from '../agent-calls/host.ts';
import { approvalOf, runStateOf, scheduleText } from './routine-words.ts';

// The newest runs a read prints; only the client reaches older ones.
export const REPORTED_RUNS = 10;

/* What `read` of a routine node gives an agent. Only a routine of the reader's own project; any other reads as not there. */
export async function routineReport(
    routines: { list(projectId: string): Promise<RoutineListResult> },
    projectId: string,
    routineId: string
): Promise<string | null> {
    const { routines: entries, timeZone } = await routines.list(projectId);
    const entry = entries.find((candidate) => candidate.routine.id === routineId);
    return entry === undefined ? null : routineReportLines(entry, timeZone).join('\n');
}

/*
 * A routine as it stands and its newest runs. Every field `routine_edit` replaces is in it under the name that tool
 * gives it, except that `at` prints as `schedule` and the title is a column of the `routine` row. The prompt or the
 * command comes last as it is written, since an edit replaces it whole.
 */
export function routineReportLines(entry: RoutineEntry, timeZone: string): string[] {
    const { routine } = entry;
    const what =
        routine.kind === 'agent'
            ? [
                  `agent\t${routine.provider}`,
                  `model\t${routine.selection?.model ?? '-'}`,
                  `effort\t${routine.selection?.options.effort ?? '-'}`,
                  `mode\t${routine.mode}`,
                  `per_run\t${routine.perRun}`
              ]
            : routine.kind === 'command'
              ? [`cwd\t${routine.cwd ?? '.'}`]
              : [`launch\t${routine.launchId}`];
    const text = routine.kind === 'agent' ? routine.prompt : routine.kind === 'command' ? routine.command : null;
    const runs = entry.runs
        .slice(0, REPORTED_RUNS)
        .map((run) =>
            [
                'run',
                run.runId,
                run.kind,
                runStateOf(run),
                new Date(run.due).toISOString(),
                run.versionNumber === undefined ? '-' : `v${run.versionNumber}`,
                run.error === undefined ? '-' : field(run.error)
            ].join('\t')
        );
    return [
        `routine\t${routine.id}\t${field(routine.title)}\t${routine.kind}\t${entry.shared ? 'shared' : 'private'}`,
        `schedule\t${scheduleText(routine.schedule)}\t${timeZone}`,
        `approved\t${approvalOf(entry)}`,
        `paused\t${entry.local.pausedAt === undefined ? 'no' : 'yes'}`,
        `next\t${entry.next === null ? '-' : new Date(entry.next).toISOString()}`,
        ...what,
        `key\t${routine.outputKey}`,
        `output\t${entry.artifactId ?? '-'}`,
        ...(runs.length === 0 ? ['note\tIt has not run yet'] : runs),
        ...(entry.runs.length > REPORTED_RUNS ? [`note\t${entry.runs.length - REPORTED_RUNS} older runs are not printed`] : []),
        ...(text === null ? [] : ['', text])
    ];
}
