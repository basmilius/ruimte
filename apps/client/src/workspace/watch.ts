import { useServers } from '@/state/server';
import { watchPool } from '@/transport/pool-watch';

/* What else a machine changes about itself comes in through `startServerInfo`, which asks again on `endpoint.changed`. */
export function startEndpointWatch(): () => void {
    return watchPool((link, endpointId) => ({
        subscriptions: [link.on('endpoint.updateChanged', ({ update }) => useServers.getState().setUpdate(endpointId, update))]
    }));
}
