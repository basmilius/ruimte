import type { TunnelProposal } from '@ruimte/contracts';
import { createProposalStore } from '@/state/proposal-store';

/* Per machine, every card in which an agent suggests a change to a hostname of its tunnel and waits for a person. */
const store = createProposalStore<TunnelProposal>((proposal) => proposal.chatId);

export const useTunnelProposals = store.useStore;
export const tunnelProposalsOf = store.proposalsOf;
export const useNodeTunnelProposals = store.useNodeProposals;
