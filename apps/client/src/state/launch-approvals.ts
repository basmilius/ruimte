import type { LaunchApproval, LaunchHeld } from '@ruimte/contracts';
import { createProposalStore } from '@/state/proposal-store';

/* Per machine, every card in which a held start asks a person to approve a launch. */
const store = createProposalStore<LaunchApproval>((approval) => approval.chatId);

export const useLaunchApprovals = store.useStore;
export const launchApprovalsOf = store.proposalsOf;
export const useNodeLaunchApprovals = store.useNodeProposals;

/* The owner of a card no chat asked for. The project's id goes in it, so a card of one project never reads as another's. */
export function projectLaunchesOwner(projectId: string): string {
    return `launches:${projectId}`;
}

/* Whether a start runs other launches than the one it names, so each needs its own name. */
export function startsGroup(launchId: string, held: readonly LaunchHeld[]): boolean {
    return held.length > 1 || held.some((launch) => launch.launchId !== launchId);
}

/* The id of a card's prompt in a stack, which a start that raised it brings to the front. */
export function launchApprovalPromptId(requestId: string): string {
    return `launch-approval:${requestId}`;
}
