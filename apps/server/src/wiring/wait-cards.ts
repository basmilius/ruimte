import type { MergeProposals } from '../git/merge-proposals.ts';
import type { LaunchApprovalRequests } from '../launches/approval-requests.ts';
import type { ProjectProposals } from '../projects/project-proposals.ts';
import type { WaitCard } from '../push/wait-text.ts';
import type { SecretService } from '../secrets/secret-service.ts';
import type { TunnelProposals } from '../tunnels/tunnel-proposals.ts';

export interface WaitCardLists {
    merges: Pick<MergeProposals, 'list'>;
    launches: Pick<LaunchApprovalRequests, 'list'>;
    secrets: Pick<SecretService, 'list'>;
    tunnels: Pick<TunnelProposals, 'list'>;
    projects: Pick<ProjectProposals, 'list'>;
}

/* The cards of an agent that wait for a person and stand in no status of its chat. */
export function waitCardsOf({ merges, launches, secrets, tunnels, projects }: WaitCardLists, chatId: string): WaitCard[] {
    return [
        ...merges.list().flatMap((card) => (card.chatId === chatId ? [{ kind: 'merge' as const, hooks: card.hooks.length, createdAt: card.createdAt }] : [])),
        ...launches.list().flatMap((card) => (card.chatId === chatId ? [{ kind: 'launch' as const, createdAt: card.createdAt }] : [])),
        ...secrets.list().flatMap((card) => (card.nodeId === chatId ? [{ kind: 'secret' as const, createdAt: card.createdAt }] : [])),
        ...tunnels.list().flatMap((card) => (card.chatId === chatId ? [{ kind: 'tunnel' as const, action: card.action, createdAt: card.createdAt }] : [])),
        ...projects.list().flatMap((card) => (card.chatId === chatId ? [{ kind: 'project' as const, createdAt: card.createdAt }] : []))
    ];
}
