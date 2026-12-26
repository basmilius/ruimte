import type { ProjectProposal } from '@ruimte/contracts';
import { createProposalStore } from '@/state/proposal-store';

/* Per machine, every suggestion it holds: an agent in Chats thinks its chat has become a project and waits for a person. */
const store = createProposalStore<ProjectProposal>((proposal) => proposal.chatId);

export const useProposals = store.useStore;
export const proposalsOf = store.proposalsOf;
export const useNodeProposals = store.useNodeProposals;
