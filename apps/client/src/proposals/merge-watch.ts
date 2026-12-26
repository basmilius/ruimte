import { MergeProposalStrategySchema, type FromMachine, type MergeProposal } from '@ruimte/contracts';
import { useMergeProposals } from '@/state/merge-proposals';
import { knownWord } from '@/transport-api/known-word';
import { watchCards } from '@/transport/pool-watch';

/* A card for a strategy this version cannot name stays out: it could not say what a confirm would do. */
function readableProposal(proposal: FromMachine<MergeProposal>): MergeProposal[] {
    const strategy = knownWord(MergeProposalStrategySchema.options, proposal.strategy);

    return strategy === null ? [] : [{ ...proposal, strategy }];
}

/* The merge cards of every machine this client holds a socket for. */
export function startMergeProposalWatch(): () => void {
    return watchCards(
        'git.mergeProposals',
        (endpointId, payload) => useMergeProposals.getState().setProposals(endpointId, payload.proposals.flatMap(readableProposal)),
        (endpointId) => useMergeProposals.getState().forget(endpointId)
    );
}
