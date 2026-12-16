import type { MergeProposal } from '@ruimte/contracts';
import { create } from 'zustand';

const NONE: readonly MergeProposal[] = [];

interface MergeProposalStore {
    /* Per machine, every card in which an agent waits for a person to let its merge run the repository's hooks. */
    proposals: Readonly<Record<string, readonly MergeProposal[]>>;
    setProposals(endpointId: string, proposals: readonly MergeProposal[]): void;
    forget(endpointId: string): void;
}

export const useMergeProposals = create<MergeProposalStore>((set, get) => ({
    proposals: {},
    setProposals(endpointId, proposals) {
        set({ proposals: { ...get().proposals, [endpointId]: proposals } });
    },
    forget(endpointId) {
        const { [endpointId]: _gone, ...proposals } = get().proposals;

        set({ proposals });
    }
}));

export function mergeProposalsOf(endpointId: string): readonly MergeProposal[] {
    return useMergeProposals.getState().proposals[endpointId] ?? NONE;
}

/* The cards of one chat, oldest first, which is the order the machine sends them in. */
export function useNodeMergeProposals(endpointId: string, chatId: string): readonly MergeProposal[] {
    const all = useMergeProposals((state) => state.proposals[endpointId] ?? NONE);

    return all.some((proposal) => proposal.chatId === chatId) ? all.filter((proposal) => proposal.chatId === chatId) : NONE;
}
