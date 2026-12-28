import type { MergeProposal } from '@ruimte/contracts';
import { createProposalStore } from '@/state/proposal-store';

/* Per machine, every card in which an agent waits for a person to let its merge run the repository's hooks. */
const store = createProposalStore<MergeProposal>((proposal) => proposal.chatId);

export const useMergeProposals = store.useStore;
export const mergeProposalsOf = store.proposalsOf;
export const useNodeMergeProposals = store.useNodeProposals;
