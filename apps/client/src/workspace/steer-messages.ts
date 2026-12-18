import type { EndpointInfo } from '@ruimte/contracts';
import { perform } from '@/action-port/perform';
import { useSettings } from '@/state/settings';
import { fireAndForget } from '@/transport-api/transport';

/*
 * A message between two agents passes no client, so the machine keeps the person's "Send to a working
 * agent right away" for it. A machine that missed the last change (it was not connected, or did not
 * know the setting yet) gets this client's choice when it connects. Only then: a change another client
 * makes while this one is connected stays.
 */
export function handOverSteering(endpointId: string, info: Pick<EndpointInfo, 'steerMessages'>): void {
    const chosen = useSettings.getState().chatSteerByDefault;

    // Absent is a machine that predates the setting and has nowhere to keep it.
    if (info.steerMessages === undefined || info.steerMessages === chosen) {
        return;
    }

    void fireAndForget('machine.setIdentity', perform('machine.setIdentity', { endpointId, steerMessages: chosen }));
}
