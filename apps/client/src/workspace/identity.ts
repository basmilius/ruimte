import type { EndpointInfo, FromMachine } from '@ruimte/contracts';
import i18next from 'i18next';
import { LOCAL_ENDPOINT_ID, endpointById, endpointForDaemon, useEndpoints, type Endpoint } from '@/state/endpoints';
import { useToasts } from '@/state/toasts';
import { forgetEndpoint } from '@/workspace/forget-endpoint';

/*
 * What the daemon behind an endpoint just said it is, and the id of the row that stands for it. A row
 * that knows a different daemon keeps everything it has, because it now reaches another machine; that
 * mismatch is reported rather than adopted.
 */
export function noteDaemonIdentity(endpointId: string, info: FromMachine<EndpointInfo>): string {
    const daemonId = info.id;
    const endpoint = endpointById(endpointId);
    if (!endpoint) {
        return endpointId;
    }
    /*
     * One row per daemon, or two rows fill with the same sessions under two keys. A row that answers
     * as another daemon looks for no twin; it is the mismatch below.
     */
    const twin = endpoint.daemonId === null || endpoint.daemonId === daemonId ? endpointForDaemon(daemonId, endpoint.id) : null;
    if (twin?.id === LOCAL_ENDPOINT_ID) {
        // This row of the account is this machine, and the local row reaches it with the local secret.
        void dropDuplicate(twin, endpoint);
        return twin.id;
    }
    // The local row keeps its reserved id. The page's own origin is a daemon only in production, and a Vite server in dev.
    if (endpoint.id === LOCAL_ENDPOINT_ID || endpoint.id === daemonId) {
        if (endpoint.daemonId !== daemonId) {
            useEndpoints.getState().learnDaemonId(endpoint.id, daemonId);
        }
        if (twin) {
            // A row of the account that answered before this one said who it is turns out to be this machine.
            void dropDuplicate(endpoint, twin);
        }
        return endpoint.id;
    }
    useEndpoints.getState().noteMismatch(endpoint.id, daemonId);
    useToasts.getState().show({
        id: `endpoint-identity-${endpoint.id}`,
        kind: 'error',
        title: i18next.t('machines:identity.mismatch.title', { label: endpoint.label }),
        description: i18next.t('machines:identity.mismatch.description', { address: endpoint.httpBaseUrl })
    });
    return endpoint.id;
}

/* The row that goes, with everything this client kept under its key; a row being worked on sends the app home first. */
async function dropDuplicate(kept: Endpoint, dropped: Endpoint): Promise<void> {
    await forgetEndpoint(dropped.id);
    reportOneMachine(kept, dropped);
}

/* A row that disappears without a word reads as a machine that was forgotten, so say which two turned out to be one. */
function reportOneMachine(kept: Endpoint, dropped: Endpoint): void {
    useToasts.getState().show({
        id: `endpoint-merged-${dropped.id}`,
        kind: 'success',
        title: i18next.t('machines:identity.merged.title', { label: dropped.label }),
        description: i18next.t('machines:identity.merged.description', { address: dropped.httpBaseUrl, machine: kept.label })
    });
}
