import { messageOf } from '@adecore/ui';
import { isExternalActor, type RoutineEntry } from '@ruimte/contracts';
import i18next from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { refreshRoutines } from '@/routines/routine-list';
import { machineTransport } from '@/transport';

/* Where a routine came from that this person did not make themselves. */
export function originWords({ madeBy, shared }: RoutineEntry): string {
    if (madeBy === undefined) {
        return i18next.t(shared ? 'routines:approval.fromOutside' : 'routines:approval.fromOutsidePrivate');
    }

    return i18next.t(isExternalActor(madeBy.chatId) ? 'routines:approval.byClient' : 'routines:approval.byAgent', { title: madeBy.title });
}

export function useRoutineApproval(endpointId: string, entry: RoutineEntry) {
    const { t } = useTranslation('routines');
    const [busy, setBusy] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    const answer = (type: 'routine.approve' | 'routine.decline'): void => {
        setBusy(true);
        setFailure(null);
        machineTransport(endpointId)
            .request(type, { projectId: entry.projectId, routineId: entry.routine.id, digest: entry.digest })
            .then(() => refreshRoutines(endpointId))
            .catch((e: unknown) => setFailure(messageOf(e, t('approval.failed'))))
            .finally(() => setBusy(false));
    };
    return { origin: originWords(entry), busy, failure, approve: () => answer('routine.approve'), decline: () => answer('routine.decline') };
}
