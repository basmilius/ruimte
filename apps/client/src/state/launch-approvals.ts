import type { LaunchApproval, LaunchHeld, LaunchSourceRef } from '@ruimte/contracts';
import { create } from 'zustand';

interface LaunchApprovalStore {
    /* By machine, every card in which a held start asks a person to approve a launch. */
    approvals: Readonly<Record<string, readonly LaunchApproval[]>>;
    setApprovals(endpointId: string, approvals: readonly LaunchApproval[]): void;
    forget(endpointId: string): void;
}

const NONE: readonly LaunchApproval[] = [];

export const useLaunchApprovals = create<LaunchApprovalStore>((set, get) => ({
    approvals: {},
    setApprovals(endpointId, approvals) {
        set({ approvals: { ...get().approvals, [endpointId]: approvals } });
    },
    forget(endpointId) {
        const { [endpointId]: _gone, ...approvals } = get().approvals;

        set({ approvals });
    }
}));

export function launchApprovalsOf(endpointId: string): readonly LaunchApproval[] {
    return useLaunchApprovals.getState().approvals[endpointId] ?? NONE;
}

/* The cards that stand under one chat, oldest first, which is the order the machine sends them in. */
export function useNodeLaunchApprovals(endpointId: string, chatId: string): readonly LaunchApproval[] {
    const all = useLaunchApprovals((state) => state.approvals[endpointId] ?? NONE);

    return all.some((approval) => approval.chatId === chatId) ? all.filter((approval) => approval.chatId === chatId) : NONE;
}

/*
 * Who a card belongs to on a canvas: the chat that asked, or else the project, which no node stands for. The project's
 * id goes in it, so a card of one project never reads as another's.
 */
export function launchApprovalOwnerOf(approval: Pick<LaunchApproval, 'chatId' | 'projectId'>): string {
    return approval.chatId ?? projectLaunchesOwner(approval.projectId);
}

export function projectLaunchesOwner(projectId: string): string {
    return `launches:${projectId}`;
}

/* Whether a start runs other launches than the one it names, so each needs its own name. */
export function startsGroup(launchId: string, held: readonly LaunchHeld[]): boolean {
    return held.length > 1 || held.some((launch) => launch.launchId !== launchId);
}

/* The one source of an extension every launch that waits comes from, or null when one is the project's own or they come from two. */
export function oneSourceOf(held: readonly LaunchHeld[]): LaunchSourceRef | null {
    const first = held[0]?.source;
    const same = first !== undefined && held.every((each) => each.source?.extension === first.extension && each.source.id === first.id);

    return same ? first : null;
}

/* The id of a card's prompt in a stack, which a start that raised it brings to the front. */
export function launchApprovalPromptId(requestId: string): string {
    return `launch-approval:${requestId}`;
}
