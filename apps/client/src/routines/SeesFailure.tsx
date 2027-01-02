import type { RoutineEntry } from '@ruimte/contracts';
import { useEffect, useEffectEvent } from 'react';
import { markFailureSeen } from '@/state/routine-failures';

/*
 * Counts a failure as seen once a person turns away from it. Any sooner its row would leave "Needs you" from under the
 * card that points at it. Keyed on the run by the caller.
 */
export function SeesFailure({ endpointId, entry }: { endpointId: string; entry: RoutineEntry }) {
    const see = useEffectEvent(() => markFailureSeen(endpointId, entry));

    useEffect(() => () => see(), []);

    return null;
}
