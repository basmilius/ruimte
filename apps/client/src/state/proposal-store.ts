import { create } from 'zustand';

interface ProposalStore<Proposal> {
    proposals: Readonly<Record<string, readonly Proposal[]>>;
    setProposals(endpointId: string, proposals: readonly Proposal[]): void;
    forget(endpointId: string): void;
}

/* The cards an agent raises and a person answers, per machine; each kind of card keeps a store of its own. */
export function createProposalStore<Proposal>(chatOf: (proposal: Proposal) => string | undefined) {
    const none: readonly Proposal[] = [];

    const useStore = create<ProposalStore<Proposal>>((set, get) => ({
        proposals: {},
        setProposals(endpointId, proposals) {
            set({ proposals: { ...get().proposals, [endpointId]: proposals } });
        },
        forget(endpointId) {
            const { [endpointId]: _gone, ...proposals } = get().proposals;

            set({ proposals });
        }
    }));

    function proposalsOf(endpointId: string): readonly Proposal[] {
        return useStore.getState().proposals[endpointId] ?? none;
    }

    /* The cards of one chat, oldest first, which is the order the machine sends them in. */
    function useNodeProposals(endpointId: string, chatId: string): readonly Proposal[] {
        const all = useStore((state) => state.proposals[endpointId] ?? none);

        return all.some((proposal) => chatOf(proposal) === chatId) ? all.filter((proposal) => chatOf(proposal) === chatId) : none;
    }

    return { useStore, proposalsOf, useNodeProposals };
}
