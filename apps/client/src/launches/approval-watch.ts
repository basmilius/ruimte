import { useLaunchApprovals } from '@/state/launch-approvals';
import { watchCards } from '@/transport/pool-watch';

/* The launch approval cards of the projects this client has open, on every machine it holds a socket for. */
export function startLaunchApprovalWatch(): () => void {
    return watchCards(
        'launch.approvals',
        (endpointId, payload) => useLaunchApprovals.getState().setProposals(endpointId, payload.approvals),
        (endpointId) => useLaunchApprovals.getState().forget(endpointId)
    );
}
