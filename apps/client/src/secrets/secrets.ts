import type { SecretRequest } from '@ruimte/contracts';
import { createProposalStore } from '@/state/proposal-store';

/* Per machine, every card in which an agent waits for a person to give a launch a secret. Never a value. */
const store = createProposalStore<SecretRequest>((request) => request.nodeId);

export const useSecrets = store.useStore;
export const secretRequestsOf = store.proposalsOf;
export const useNodeSecretRequests = store.useNodeProposals;
