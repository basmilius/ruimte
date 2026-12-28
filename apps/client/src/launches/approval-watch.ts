import { useLaunchApprovals } from '@/state/launch-approvals';
import { watchCards } from '@/transport/pool-watch';

/* The launch approval cards of every project, open here or not, on every machine this client holds a socket for. */
export function startLaunchApprovalWatch(): () => void {
    return watchCards(
        'launch.approvals',
        (endpointId, payload) => useLaunchApprovals.getState().setProposals(endpointId, payload.approvals),
        (endpointId) => useLaunchApprovals.getState().forget(endpointId)
    );
}
