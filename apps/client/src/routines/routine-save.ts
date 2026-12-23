import { messageOf } from '@adecore/ui';
import type { Routine } from '@ruimte/contracts';
import i18next from 'i18next';
import { refreshRoutines, useRoutineLists } from '@/routines/routine-list';
import { machineTransport } from '@/transport';
import { TransportError } from '@/transport-api/transport';

export function routineIdsTaken(endpointId: string, projectId: string): Set<string> {
    const list = useRoutineLists.getState().lists[endpointId];
    return new Set(
        list?.status === 'ready'
            ? list.result.routines.filter((entry) => entry.projectId === projectId).flatMap((entry) => [entry.routine.id, entry.routine.outputKey])
            : []
    );
}

interface RoutineSave {
    projectId: string;
    routine: Routine;
    shared: boolean;
    /* The account this person runs it on; undefined is the default one. */
    account: string | undefined;
}

/* A person's save of a routine against the rev they read it at. Resolves the rev the machine wrote. */
export async function saveRoutineAt(endpointId: string, baseRev: number, { projectId, routine, shared, account }: RoutineSave): Promise<number> {
    const { rev } = await machineTransport(endpointId).request('routine.save', { projectId, baseRev, routine, shared, account: account ?? null });

    return rev;
}

/* A person's save against the rev the list read. */
export async function saveRoutine(endpointId: string, save: RoutineSave): Promise<void> {
    const list = useRoutineLists.getState().lists[endpointId];
    const baseRev = list?.status === 'ready' ? (list.result.revs[save.projectId] ?? 0) : 0;
    await saveRoutineAt(endpointId, baseRev, save);
    refreshRoutines(endpointId);
}

export function saveFailureWords(error: unknown): string {
    if (error instanceof TransportError && error.code === 'rev-conflict') {
        return i18next.t('routines:form.changedMeanwhile');
    }

    return messageOf(error, i18next.t('routines:form.failed'));
}
