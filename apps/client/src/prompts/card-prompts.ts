import type {
    BrowserRunApproval,
    ComputerApproval,
    LaunchApproval,
    MergeProposal,
    ProjectProposal,
    SecretRequest,
    Task,
    TunnelProposal
} from '@ruimte/contracts';
import {
    browserRunPrompt,
    computerPrompt,
    launchApprovalPrompt,
    mergeProposalPrompt,
    proposalPrompt,
    secretPrompt,
    tunnelProposalPrompt,
    type RuimtePrompt
} from '@/prompts/ruimte-prompts';
import type { Delegate } from '@/state/delegation';

/* The cards the machine raises for its agents; each names the chat or terminal whose agent asks. */
export interface AgentCards {
    computer: readonly ComputerApproval[];
    browserRuns: readonly BrowserRunApproval[];
    secrets: readonly SecretRequest[];
    proposals: readonly ProjectProposal[];
    tunnelProposals: readonly TunnelProposal[];
    mergeProposals: readonly MergeProposal[];
    launchApprovals: readonly LaunchApproval[];
}

/* The cards one chat raised, as the prompts it shows. */
export function cardPromptsOf(endpointId: string, chatId: string, cards: AgentCards): RuimtePrompt[] {
    return [
        ...cards.computer.filter((request) => request.nodeId === chatId).map((request) => computerPrompt(chatId, request)),
        ...cards.browserRuns.filter((request) => request.nodeId === chatId).map((request) => browserRunPrompt(endpointId, chatId, request)),
        ...cards.secrets.filter((request) => request.nodeId === chatId).map((request) => secretPrompt(endpointId, chatId, request)),
        ...cards.proposals.filter((proposal) => proposal.chatId === chatId).map((proposal) => proposalPrompt(endpointId, chatId, proposal)),
        ...cards.tunnelProposals.filter((proposal) => proposal.chatId === chatId).map((proposal) => tunnelProposalPrompt(endpointId, chatId, proposal)),
        ...cards.mergeProposals.filter((proposal) => proposal.chatId === chatId).map((proposal) => mergeProposalPrompt(endpointId, chatId, proposal)),
        ...cards.launchApprovals.filter((approval) => approval.chatId === chatId).map((approval) => launchApprovalPrompt(endpointId, approval))
    ];
}

/*
 * The cards of the agents a chat delegated to, each naming the agent that asks. A hidden agent has no view, so the
 * chat that opened it is where a person finds its card, as they find its permission requests there.
 */
export function delegatedCardPromptsOf(endpointId: string, delegates: readonly Delegate[], cardsOn: (endpointId: string) => AgentCards): RuimtePrompt[] {
    return delegates.flatMap(({ endpointId: machine, task }) => {
        const cards = cardsOn(machine);
        // Computer use and a move into a project are answered through this window's own machine, never another one.
        const answerable = machine === endpointId ? cards : { ...cards, computer: [], proposals: [] };

        return cardPromptsOf(machine, task.childId, answerable).map((prompt) => ({ ...prompt, source: sourceOf(task) }));
    });
}

function sourceOf(task: Task): NonNullable<RuimtePrompt['source']> {
    return { label: task.title };
}
