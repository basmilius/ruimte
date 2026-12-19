import { useLaunchApprovals } from '@/state/launch-approvals';
import { pool } from '@/transport';
import { machineAnswers } from '@/transport/features';
import { joinWatches, snapshotWatch, watchPool, type WatchablePool } from '@/transport/pool-watch';

/*
 * The launch approval cards of every machine this client holds a socket for. The machine tells every socket the whole
 * list whenever it changes; a socket that opens asks once, unless the machine is older than the cards.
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
