import type { GeneratedCommands } from '@/commands/generated';
import { showRoutine, type RoutineMoment, type RoutineRef } from '@/state/routines-panel';

const SHOW_ROUTINE_PREFIX = 'show-routine-';

/* The command that shows a routine, for a window that has no Routines panel to hand to the one that does. */
export function showRoutineCommand({ projectId, routineId }: RoutineRef, moment: RoutineMoment): string {
    const run = typeof moment === 'string' ? [] : [moment.runId];

    return `${SHOW_ROUTINE_PREFIX}${[projectId, routineId, ...run].map(encodeURIComponent).join('/')}`;
}

export const ROUTINE_GENERATED: readonly GeneratedCommands[] = [
    {
        prefix: SHOW_ROUTINE_PREFIX,
        usage: 'routines',
        run: (rest) => {
            const [projectId, routineId, runId] = rest.split('/').map(decodeURIComponent);

            if (projectId !== undefined && routineId !== undefined) {
                showRoutine({ projectId, routineId }, runId === undefined ? 'newest' : { runId });
            }
        }
    }
];
