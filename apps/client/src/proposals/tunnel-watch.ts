import { TunnelProposalActionSchema, type FromMachine, type TunnelProposal } from '@ruimte/contracts';
import { useTunnelProposals } from '@/state/tunnel-proposals';
import { knownWord } from '@/transport-api/known-word';
import { watchCards } from '@/transport/pool-watch';

/* A card for a change this version cannot name stays out: it could not say what a confirm would do. */
function readableProposal(proposal: FromMachine<TunnelProposal>): TunnelProposal[] {
    const action = knownWord(TunnelProposalActionSchema.options, proposal.action);

    return action === null ? [] : [{ ...proposal, action }];
}

/* The tunnel suggestions of every machine this client holds a socket for. */
export function startTunnelProposalWatch(): () => void {
    return watchCards(
        'tunnel.proposals',
        (endpointId, payload) => useTunnelProposals.getState().setProposals(endpointId, payload.proposals.flatMap(readableProposal)),
        (endpointId) => useTunnelProposals.getState().forget(endpointId)
    );
}
