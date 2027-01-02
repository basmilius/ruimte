import type { PromptAction, ApprovalButtonSpec, HostPrompt, PromptSubject } from '@adecore/agents-react/prompts';
import {
    ComputerApprovalChoiceSchema,
    secretLifetimesOf,
    type AgentRequest,
    type BrowserRunApproval,
    type ComputerApproval,
    type ComputerApprovalChoice,
    type LaunchApproval,
    type MergeProposal,
    type ProjectProposal,
    type SecretRequest,
    type TunnelProposal
} from '@ruimte/contracts';
import i18next from 'i18next';
import { basenameOf } from '@/paths/file-path';
import { launchApprovalAnswersOf, type ReadLaunch } from '@/prompts/launch-answers';
import type { ProposalAnswers, TunnelProposalAnswers } from '@/proposals/answer';
import type { SecretAnswers, SecretValues } from '@/secrets/answer';
import { launchApprovalPromptId } from '@/state/launch-approvals';

/*
 * What Ruimte asks beside a chat's own prompts. The machine asks, and not the CLI, for an agent to
 * operate an app, for its browser to reach public addresses, for a secret, about an agent's
 * suggestion to make its chat a project or to change a hostname of the machine's tunnel, before an
 * agent's merge runs the repository's hooks, and before a held launch runs a command of the project. A terminal whose TUI waits is answered only in that TUI.
 */
type RuimtePromptData =
    | { kind: 'computer-approval'; request: ComputerApproval }
    | { kind: 'browser-run-approval'; endpointId: string; request: BrowserRunApproval }
    | { kind: 'secret-request'; endpointId: string; request: SecretRequest }
    | { kind: 'project-proposal'; endpointId: string; proposal: ProjectProposal }
    | { kind: 'tunnel-proposal'; endpointId: string; proposal: TunnelProposal }
    | { kind: 'merge-proposal'; endpointId: string; proposal: MergeProposal }
    | { kind: 'launch-approval'; endpointId: string; approval: LaunchApproval }
    | { kind: 'terminal-waiting'; since: number; request?: AgentRequest };

/* The field of a secret card's answer; the value travels in it only from the card to the machine. */
export const SECRET_ANSWER_FIELD = 'value';

/* The answer that carries how long a file card's files stay; no field is named so, since a field name is a variable name. */
export const SECRET_LIFETIME_ANSWER = '@lifetime';

/*
 * What a card's answer saves: one value, or one per field of a card that asks for several, with the
 * lifetime the person picked when the card offers it; null while a value is empty.
 */
function secretAnswerOf(request: SecretRequest, answers: Readonly<Record<string, string>>): SecretValues | null {
    const lifetime = secretLifetimesOf(request).find((offered) => offered === answers[SECRET_LIFETIME_ANSWER]);
    const kept = lifetime === undefined ? {} : { lifetime };

    if (request.fields === undefined) {
        const value = answers[SECRET_ANSWER_FIELD];

        return value ? { value, ...kept } : null;
    }

    const values = Object.fromEntries(request.fields.map((field) => [field.name, answers[field.name] ?? '']));

    return Object.values(values).every((value) => value !== '') ? { values, ...kept } : null;
}

/* Decline is the one choice a secret card offers besides Save, and the one a suggestion's card sends to the machine. */
export const SECRET_DECLINE = 'decline';

/* The yes of a tunnel, merge or browser card, which the machine runs. */
export const PROPOSAL_CONFIRM = 'confirm';

/* The yes of a launch card that also approves the other launches the person read: the digest of each by its id. */
export function approveWithAction(others: readonly ReadLaunch[]): PromptAction {
    return { kind: 'answer', answers: Object.fromEntries(others.map(({ launchId, digest }) => [launchId, digest])) };
}

export interface RuimtePrompt extends HostPrompt {
    data: RuimtePromptData;

    /* The agent that asks, on a card that stands in the chat that delegated to it. */
    source?: { label: string };
}

function isComputerChoice(choiceId: string): choiceId is ComputerApprovalChoice {
    return ComputerApprovalChoiceSchema.safeParse(choiceId).success;
}

export function computerPrompt(nodeId: string, request: ComputerApproval): RuimtePrompt {
    return {
        id: `computer:${nodeId}:${request.requestId}`,
        createdAt: request.createdAt,
        blocking: true,
        asks: 'approval',
        data: { kind: 'computer-approval', request }
    };
}

export function browserRunPrompt(endpointId: string, nodeId: string, request: BrowserRunApproval): RuimtePrompt {
    return {
        id: `browser-run:${nodeId}:${request.requestId}`,
        createdAt: request.createdAt,
        blocking: true,
        asks: 'approval',
        data: { kind: 'browser-run-approval', endpointId, request }
    };
}

export function secretPrompt(endpointId: string, nodeId: string, request: SecretRequest): RuimtePrompt {
    return {
        id: `secret:${nodeId}:${request.requestId}`,
        createdAt: request.createdAt,
        blocking: true,
        asks: 'question',
        data: { kind: 'secret-request', endpointId, request }
    };
}

export function proposalPrompt(endpointId: string, chatId: string, proposal: ProjectProposal): RuimtePrompt {
    return {
        id: `project-proposal:${chatId}:${proposal.proposalId}`,
        createdAt: proposal.createdAt,
        blocking: true,
        asks: 'question',
        data: { kind: 'project-proposal', endpointId, proposal }
    };
}

export function tunnelProposalPrompt(endpointId: string, chatId: string, proposal: TunnelProposal): RuimtePrompt {
    return {
        id: `tunnel-proposal:${chatId}:${proposal.proposalId}`,
        createdAt: proposal.createdAt,
        blocking: true,
        asks: 'question',
        data: { kind: 'tunnel-proposal', endpointId, proposal }
    };
}

export function tunnelProposalHeading(proposal: TunnelProposal): string {
    const words = { hostname: proposal.hostname, port: String(proposal.port ?? '') };

    if (proposal.kind === 'mcp' && proposal.action === 'on') {
        return i18next.t('prompts:tunnelProposal.onMcp', words);
    }

    return i18next.t(`prompts:tunnelProposal.${proposal.action}`, words);
}

export function mergeProposalPrompt(endpointId: string, chatId: string, proposal: MergeProposal): RuimtePrompt {
    return {
        id: `merge-proposal:${chatId}:${proposal.proposalId}`,
        createdAt: proposal.createdAt,
        blocking: true,
        asks: 'question',
        data: { kind: 'merge-proposal', endpointId, proposal }
    };
}

export function mergeProposalHeading(proposal: MergeProposal): string {
    return i18next.t(`prompts:mergeProposal.${proposal.strategy}`, { branch: proposal.branch, into: proposal.into });
}

/* Keyed on the card alone, so the stack finds it whether it stands under the chat that asked or under the project. */
export function launchApprovalPrompt(endpointId: string, approval: LaunchApproval): RuimtePrompt {
    return {
        id: launchApprovalPromptId(approval.requestId),
        createdAt: approval.createdAt,
        blocking: true,
        asks: 'approval',
        data: { kind: 'launch-approval', endpointId, approval }
    };
}

export function launchApprovalHeading(approval: Pick<LaunchApproval, 'name' | 'worktree'>): string {
    if (approval.worktree !== undefined) {
        return i18next.t('prompts:launchApproval.headingInWorktree', { name: approval.name, worktree: basenameOf(approval.worktree) });
    }

    return i18next.t('prompts:launchApproval.heading', { name: approval.name });
}

export function waitingPrompt(nodeId: string, since: number, request?: AgentRequest): RuimtePrompt {
    return {
        id: `waiting:${nodeId}${request ? `:${request.id}` : ''}`,
        createdAt: since,
        blocking: true,
        asks: request?.kind ?? 'approval',
        data: { kind: 'terminal-waiting', since, ...(request ? { request } : {}) }
    };
}

export function waitingHeading(request?: AgentRequest): string {
    return request ? i18next.t(`prompts:waiting.${request.kind}`, { tool: request.toolName }) : i18next.t('prompts:waiting.heading');
}

// A record rather than a list, so a kind left out does not compile: its card would draw nothing.
const RUIMTE_KINDS: ReadonlySet<unknown> = new Set(
    Object.keys({
        'computer-approval': true,
        'browser-run-approval': true,
        'secret-request': true,
        'project-proposal': true,
        'tunnel-proposal': true,
        'merge-proposal': true,
        'launch-approval': true,
        'terminal-waiting': true
    } satisfies Record<RuimtePromptData['kind'], true>)
);

export function isRuimtePrompt(prompt: HostPrompt): prompt is RuimtePrompt {
    return RUIMTE_KINDS.has((prompt.data as Partial<RuimtePromptData> | null)?.kind);
}

/* Terminal status snapshots rebuild requests, so equal content must still keep the stack steady. */
export function ruimtePayloadOf(subject: PromptSubject): unknown {
    if (subject.kind === 'chat') {
        return subject.item;
    }
    if (!isRuimtePrompt(subject.prompt)) {
        return subject.prompt.data;
    }
    const { data } = subject.prompt;
    if (data.kind === 'computer-approval' || data.kind === 'browser-run-approval' || data.kind === 'secret-request') {
        return data.request;
    }
    if (data.kind === 'project-proposal' || data.kind === 'tunnel-proposal' || data.kind === 'merge-proposal') {
        return data.proposal;
    }
    if (data.kind === 'launch-approval') {
        return data.approval;
    }
    return data.request ? JSON.stringify(data.request) : data.since;
}

export function computerButtons(): ApprovalButtonSpec[] {
    const choose = (choiceId: ComputerApprovalChoice) => ({ kind: 'choose', choiceId }) as const;
    return [
        { id: 'deny', label: i18next.t('prompts:computer.deny'), primary: false, action: choose('deny') },
        { id: 'always', label: i18next.t('prompts:computer.always'), primary: false, lasting: true, action: choose('always') },
        { id: 'once', label: i18next.t('prompts:computer.once'), primary: true, action: choose('once') }
    ];
}

/* The cards a person answers with one yes or no, by their kind. */
type ConfirmedAnswers = Readonly<Record<'tunnel-proposal' | 'merge-proposal' | 'browser-run-approval', TunnelProposalAnswers>>;

export function browserRunButtons(): ApprovalButtonSpec[] {
    return [
        { id: 'deny', label: i18next.t('prompts:browserRun.deny'), primary: false, action: { kind: 'choose', choiceId: SECRET_DECLINE } },
        { id: 'allow', label: i18next.t('prompts:browserRun.allow'), primary: true, action: { kind: 'choose', choiceId: PROPOSAL_CONFIRM } }
    ];
}

/*
 * Sends a card's answer to the machine, which says whether it still waited. A waiting terminal is
 * answered only in its TUI, so it sends nothing.
 */
export async function answerRuimtePrompt(
    prompt: HostPrompt,
    action: PromptAction,
    answerComputer: (requestId: string, choice: ComputerApprovalChoice) => Promise<boolean>,
    secrets: SecretAnswers,
    proposals: ProposalAnswers,
    confirmed: ConfirmedAnswers
): Promise<void> {
    if (!isRuimtePrompt(prompt) || prompt.data.kind === 'terminal-waiting') {
        throw new Error(i18next.t('prompts:error.terminalOnly'));
    }
    const { data } = prompt;
    const declined = action.kind === 'choose' && action.choiceId === SECRET_DECLINE;
    const accepts = action.kind === 'choose' && action.choiceId === PROPOSAL_CONFIRM;
    let accepted = false;
    if (data.kind === 'tunnel-proposal' || data.kind === 'merge-proposal' || data.kind === 'browser-run-approval') {
        const { endpointId } = data;
        const cardId = data.kind === 'browser-run-approval' ? data.request.requestId : data.proposal.proposalId;
        const answers = confirmed[data.kind];
        if (declined) {
            accepted = await answers.decline(endpointId, cardId);
        } else if (accepts) {
            // A refusal of the machine, Cloudflare or git throws its own sentence, which the card shows.
            accepted = await answers.confirm(endpointId, cardId);
        }
    } else if (data.kind === 'launch-approval') {
        const { endpointId, approval } = data;
        const launchAnswers = launchApprovalAnswersOf();

        if (launchAnswers !== undefined && declined) {
            accepted = await launchAnswers.decline(endpointId, approval.requestId);
        } else if (launchAnswers !== undefined && accepts) {
            // A launch that changed since the card asked throws the machine's sentence, which the card shows.
            accepted = await launchAnswers.approve(endpointId, approval);
        } else if (launchAnswers !== undefined && action.kind === 'answer') {
            const others = Object.entries(action.answers).map(([launchId, digest]) => ({ launchId, digest }));

            accepted = await launchAnswers.approve(endpointId, approval, others);
        }
    } else if (data.kind === 'project-proposal') {
        // Review opens the dialog from the card itself; only a no reaches the machine from here.
        accepted = declined && (await proposals.decline(data.endpointId, data.proposal.proposalId));
    } else if (data.kind === 'secret-request') {
        const answer = action.kind === 'answer' ? secretAnswerOf(data.request, action.answers) : null;
        if (answer !== null) {
            accepted = await secrets.save(data.endpointId, data.request.requestId, answer);
        } else if (declined) {
            accepted = await secrets.decline(data.endpointId, data.request.requestId);
        }
    } else if (action.kind === 'choose' && isComputerChoice(action.choiceId)) {
        accepted = await answerComputer(data.request.requestId, action.choiceId);
    }
    if (!accepted) {
        throw new Error(i18next.t('prompts:error.expired'));
    }
}
