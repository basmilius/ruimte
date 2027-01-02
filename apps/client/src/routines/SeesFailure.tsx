import type { RoutineEntry } from '@ruimte/contracts';
import { useEffect, useEffectEvent, useRef } from 'react';
import { markFailureSeen } from '@/state/routine-failures';

/*
 * Counts a failure as seen once a person turns away from it. Any sooner its row would leave "Needs you" from under the
 * card that points at it. A window without the focus showed it to nobody. Keyed on the run by the caller.
 */
export function SeesFailure({ endpointId, entry }: { endpointId: string; entry: RoutineEntry }) {
    const looked = useRef(false);
    const see = useEffectEvent(() => {
        if (looked.current) {
            markFailureSeen(endpointId, entry);
        }
    });

    useEffect(() => {
        const look = (): void => {
            looked.current ||= document.hasFocus();
        };

        look();
        window.addEventListener('focus', look);

        return () => {
            window.removeEventListener('focus', look);
            see();
        };
    }, []);

    return null;
}
