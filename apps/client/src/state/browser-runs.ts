import type { BrowserRunApproval, BrowserRunSession } from '@ruimte/contracts';
import { create } from 'zustand';
import { createProposalStore } from '@/state/proposal-store';

const NONE: readonly BrowserRunSession[] = [];

interface BrowserRunStore {
    /* Per machine, the headless browsers its agents have open and how far each page is. */
    sessions: Readonly<Record<string, readonly BrowserRunSession[]>>;
    setSessions(endpointId: string, sessions: readonly BrowserRunSession[]): void;
    forget(endpointId: string): void;
}

export const useBrowserRuns = create<BrowserRunStore>((set, get) => ({
    sessions: {},
    setSessions(endpointId, sessions) {
        set({ sessions: { ...get().sessions, [endpointId]: sessions } });
    },
    forget(endpointId) {
        const { [endpointId]: _gone, ...sessions } = get().sessions;

        set({ sessions });
    }
}));

/* The browsers the agent of one chat has open, oldest first. */
export function useNodeBrowserRuns(endpointId: string, nodeId: string): readonly BrowserRunSession[] {
    const all = useBrowserRuns((state) => state.sessions[endpointId] ?? NONE);

    return all.some((session) => session.nodeId === nodeId) ? all.filter((session) => session.nodeId === nodeId) : NONE;
}

/* Per machine, every card in which an agent waits for a person to let its browser reach public addresses. */
const approvals = createProposalStore<BrowserRunApproval>((approval) => approval.nodeId);

export const useBrowserRunApprovals = approvals.useStore;
export const browserRunApprovalsOf = approvals.proposalsOf;
export const useNodeBrowserRunApprovals = approvals.useNodeProposals;
