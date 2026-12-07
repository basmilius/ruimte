import { MergeProposalStrategySchema, type FromMachine, type MergeProposal } from '@ruimte/contracts';
import { useMergeProposals } from '@/state/merge-proposals';
import { pool } from '@/transport';
import { knownWord } from '@/transport-api/known-word';
import { machineAnswers } from '@/transport/features';
import { joinWatches, snapshotWatch, watchPool, type WatchablePool } from '@/transport/pool-watch';

/* A card for a strategy this version cannot name stays out: it could not say what a confirm would do. */
function readableProposal(proposal: FromMachine<MergeProposal>): MergeProposal[] {
    const strategy = knownWord(MergeProposalStrategySchema.options, proposal.strategy);

    return strategy === null ? [] : [{ ...proposal, strategy }];
}

/*
 * The merge cards of every machine this client holds a socket for. The machine tells every socket the whole list
 * whenever it changes; a socket that opens asks once, unless the machine is older than the request.
 */
export function startMergeProposalWatch(source: WatchablePool = pool): () => void {
    return watchPool(
        (link, endpointId) =>
            joinWatches(
                snapshotWatch(
                    link,
                    'git.mergeProposals',
                    'git.mergeProposals',
                    (payload) => useMergeProposals.getState().setProposals(endpointId, payload.proposals.flatMap(readableProposal)),
                    () => machineAnswers(link.connection, 'git.mergeProposals')
                ),
                { subscriptions: [() => useMergeProposals.getState().forget(endpointId)] }
            ),
        source
    );
}
