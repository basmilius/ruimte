import type { Area } from '../area.ts';
import type { MergeProposals } from '../git/merge-proposals.ts';

interface MergeProposalsDeps {
    proposals: Pick<MergeProposals, 'list' | 'confirm' | 'decline' | 'subscribe'>;
}

/*
 * The cards of merges whose hooks wait on a person. A card is answered wherever it shows, a phone or another computer of
 * the account too, as a chat's approval is; the yes runs only the merge the card names, after reading its hooks again.
 */
export function mergeProposalsArea({ proposals }: MergeProposalsDeps): Area {
    return {
        name: 'merge-proposals',
        sources: [proposals],
        handlers: (dispatcher) => {
            dispatcher.register('git.mergeProposals', () => ({ proposals: proposals.list() }));
            dispatcher.register('git.mergeProposalConfirm', async ({ proposalId }) => ({ accepted: await proposals.confirm(proposalId) }));
            dispatcher.register('git.mergeProposalDecline', ({ proposalId }) => ({ accepted: proposals.decline(proposalId) }));
        }
    };
}
