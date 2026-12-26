import { useProposals } from '@/proposals/proposals';
import { watchCards } from '@/transport/pool-watch';

/* The project suggestions of every machine this client holds a socket for. */
export function startProposalWatch(): () => void {
    return watchCards(
        'chat.proposals',
        (endpointId, payload) => useProposals.getState().setProposals(endpointId, payload.proposals),
        (endpointId) => useProposals.getState().forget(endpointId)
    );
}
