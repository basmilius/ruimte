import { messageOf } from '@adecore/ui';
import type { Routine } from '@ruimte/contracts';
import i18next from 'i18next';
import { refreshRoutines } from '@/routines/routine-list';
import { useRoutineLists } from '@/state/routine-lists';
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

/* The rev of a project's routines as the list last read them. */
export function listedRev(endpointId: string, projectId: string): number {
    const list = useRoutineLists.getState().lists[endpointId];

    return list?.status === 'ready' ? (list.result.revs[projectId] ?? 0) : 0;
}

/* A person's save from the form. The list is read again after a failure too, so another try knows the rev of now. */
export async function saveRoutine(endpointId: string, baseRev: number, save: RoutineSave): Promise<void> {
    try {
        await saveRoutineAt(endpointId, baseRev, save);
    } finally {
        refreshRoutines(endpointId);
    }
}

export function isRevConflict(error: unknown): boolean {
    return error instanceof TransportError && error.code === 'rev-conflict';
}

export function saveFailureWords(error: unknown): string {
    if (isRevConflict(error)) {
        return i18next.t('routines:form.changedMeanwhile');
    }

    return messageOf(error, i18next.t('routines:form.failed'));
}
