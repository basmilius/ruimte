import { useLaunchApprovals } from '@/state/launch-approvals';
import { pool } from '@/transport';
import { machineAnswers } from '@/transport/features';
import { joinWatches, snapshotWatch, watchPool, type WatchablePool } from '@/transport/pool-watch';

/*
 * The launch approval cards of the projects this client has open, on every machine it holds a socket for. The machine
 * sends the whole list on a change; a socket that opens asks once, unless the machine is older than the cards.
 */
export function startLaunchApprovalWatch(source: WatchablePool = pool): () => void {
    return watchPool(
        (link, endpointId) =>
            joinWatches(
                snapshotWatch(
                    link,
                    'launch.approvals',
                    'launch.approvals',
                    (payload) => useLaunchApprovals.getState().setApprovals(endpointId, payload.approvals),
                    () => machineAnswers(link.connection, 'launch.approvals')
                ),
                { subscriptions: [() => useLaunchApprovals.getState().forget(endpointId)] }
            ),
        source
    );
}
