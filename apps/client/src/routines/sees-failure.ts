import type { RoutineEntry } from '@ruimte/contracts';
import { useEffect } from 'react';
import { lastFailure, markFailureSeen } from '@/state/routine-failures';

/* While the caller shows a routine, or the run named, its failure counts as seen. A window left open behind another one saw nothing. */
export function useSeesFailure(endpointId: string, entry: RoutineEntry, runId?: string): void {
    const failedId = lastFailure(entry)?.runId;
    const shown = failedId !== undefined && (runId === undefined || runId === failedId);

    useEffect(() => {
        if (!shown) {
            return;
        }

        const see = (): void => {
            if (document.hasFocus()) {
                markFailureSeen(endpointId, entry);
            }
        };

        see();
        window.addEventListener('focus', see);

        return () => window.removeEventListener('focus', see);
    }, [endpointId, entry, shown]);
}
