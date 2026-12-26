import { describe, expect, test } from 'bun:test';
import { isBlockingSubject, promptCreatedAt, promptIdOf, type HostPrompt, type PromptAction, type PromptSubject } from '@adecore/agents-react/prompts';
import type { ComputerApprovalChoice, LaunchApproval, ProjectProposal, SecretRequest } from '@ruimte/contracts';
import {
    answerRuimtePrompt,
    computerPrompt,
    launchApprovalPrompt,
    PROPOSAL_CONFIRM,
    proposalPrompt,
    provideLaunchApprovalAnswers,
    ruimtePayloadOf,
    SECRET_DECLINE,
    secretPrompt,
    waitingPrompt,
    type LaunchApprovalAnswers
} from '@/prompts/ruimte-prompts';
import type { ProposalAnswers } from '@/proposals/answer';
import type { SecretAnswers } from '@/secrets/answer';

const request = {
    requestId: 'computer-1',
    nodeId: 'chat-1',
    surface: 'chat' as const,
    nodeTitle: 'Docs',
    projectId: 'p1',
    projectName: 'Ruimte',
    app: { name: 'TextEdit', bundleId: 'com.example.textedit' },
    command: 'state',
    createdAt: 7,
    expiresAt: 600_007
};

function machine(accepted = true) {
    const calls: unknown[][] = [];
    const answer = async (requestId: string, choice: ComputerApprovalChoice): Promise<boolean> => {
        calls.push([requestId, choice]);
        return accepted;
    };
    return { calls, answer };
}

function secretMachine(accepted = true) {
    const calls: unknown[][] = [];
    const answers: SecretAnswers = {
        save: async (endpointId, requestId, value) => {
            calls.push(['save', endpointId, requestId, value]);
            return accepted;
        },
        decline: async (endpointId, requestId) => {
            calls.push(['decline', endpointId, requestId]);
            return accepted;
        }
    };
    return { calls, answers };
}

async function unasked(): Promise<never> {
    throw new Error('This card answered through the wrong port');
}

interface CardAnswers {
    computer: (requestId: string, choice: ComputerApprovalChoice) => Promise<boolean>;
    secrets: SecretAnswers;
    proposals: ProposalAnswers;
}

/* Answers a card with only the ports it is about; reaching any other one fails the test. */
function answerCard(
    prompt: HostPrompt,
    action: PromptAction,
    { computer = unasked, secrets = { save: unasked, decline: unasked }, proposals = { decline: unasked } }: Partial<CardAnswers> = {}
): Promise<void> {
    const others = { confirm: unasked, decline: unasked };

    return answerRuimtePrompt(prompt, action, computer, secrets, proposals, others, others);
}

describe('a computer use card', () => {
    const card: PromptSubject = { kind: 'host', nodeId: 'chat-1', prompt: computerPrompt('chat-1', request) };

    test('answers the machine with the choice, and a card that is gone is an error', async () => {
        const { calls, answer } = machine();
        const prompt = computerPrompt('chat-1', request);
        await answerCard(prompt, { kind: 'choose', choiceId: 'always' }, { computer: answer });
        expect(calls).toEqual([['computer-1', 'always']]);
        await expect(answerCard(prompt, { kind: 'choose', choiceId: 'once' }, { computer: machine(false).answer })).rejects.toThrow('Already answered');
        await expect(answerCard(prompt, { kind: 'choose', choiceId: 'allow' }, { computer: answer })).rejects.toThrow();
        expect(calls).toHaveLength(1);
    });

    test('blocks, is dated by when the agent first asked, and stands for its request, so a card read again is the same card', () => {
        expect(isBlockingSubject(card)).toBe(true);
        expect(promptCreatedAt(card)).toBe(7);
        expect(promptIdOf(card)).toBe('computer:chat-1:computer-1');
        expect(ruimtePayloadOf(card)).toBe(ruimtePayloadOf({ kind: 'host', nodeId: 'chat-1', prompt: computerPrompt('chat-1', request) }));
    });
});

describe('a waiting terminal', () => {
    test('sends nothing, since only its TUI answers', async () => {
        const { calls, answer } = machine();
        await expect(answerCard(waitingPrompt('terminal-1', 1), { kind: 'choose', choiceId: 'allow' }, { computer: answer })).rejects.toThrow();
        expect(calls).toEqual([]);
    });

    test('keeps an id of its own beside a chat request of the same node', () => {
        const waiting: PromptSubject = { kind: 'host', nodeId: 'node', prompt: waitingPrompt('node', 5) };
        expect(promptIdOf(waiting)).toBe('waiting:node');
        expect(promptCreatedAt(waiting)).toBe(5);
        expect(isBlockingSubject(waiting)).toBe(true);
    });
});

describe('a secret card', () => {
    const secret: SecretRequest = {
        requestId: 'secret-1',
        nodeId: 'chat-1',
        projectId: 'p1',
        launchId: 'api',
        launchName: 'API',
        variable: 'API_KEY',
        label: 'Stripe test key',
        reason: 'Checkout calls Stripe',
        replaces: false,
        createdAt: 9,
        expiresAt: 900_009
    };
    const card: PromptSubject = { kind: 'host', nodeId: 'chat-1', prompt: secretPrompt('m1', 'chat-1', secret) };

    test('saves the typed value to the machine that asked, or declines', async () => {
        const { calls, answers } = secretMachine();
        const prompt = secretPrompt('m1', 'chat-1', secret);
        await answerCard(prompt, { kind: 'answer', answers: { value: 'sk_test_1' } }, { secrets: answers });
        await answerCard(prompt, { kind: 'choose', choiceId: 'decline' }, { secrets: answers });
        expect(calls).toEqual([
            ['save', 'm1', 'secret-1', { value: 'sk_test_1' }],
            ['decline', 'm1', 'secret-1']
        ]);
    });

    test('a card with fields saves one value per field, and only once every field has one', async () => {
        const { calls, answers } = secretMachine();
        const prompt = secretPrompt('m1', 'chat-1', {
            ...secret,
            delivery: 'file',
            launchId: undefined,
            fields: [
                { name: 'EMAIL', label: 'E-mail', masked: false },
                { name: 'PASSWORD', label: 'Password' }
            ]
        });

        await expect(answerCard(prompt, { kind: 'answer', answers: { EMAIL: 'me@example.com' } }, { secrets: answers })).rejects.toThrow();
        await answerCard(prompt, { kind: 'answer', answers: { EMAIL: 'me@example.com', PASSWORD: 'hunter2' } }, { secrets: answers });
        expect(calls).toEqual([['save', 'm1', 'secret-1', { values: { EMAIL: 'me@example.com', PASSWORD: 'hunter2' } }]]);
    });

    test('an empty value sends nothing, and a card that is gone is an error', async () => {
        const { calls, answers } = secretMachine(false);
        const prompt = secretPrompt('m1', 'chat-1', secret);
        await expect(answerCard(prompt, { kind: 'answer', answers: { value: '' } }, { secrets: answers })).rejects.toThrow();
        expect(calls).toEqual([]);
        await expect(answerCard(prompt, { kind: 'choose', choiceId: 'decline' }, { secrets: answers })).rejects.toThrow('Already answered');
    });

    test('a file card saves with the lifetime the person picked, when it offers that one', async () => {
        const { calls, answers } = secretMachine();
        const files: SecretRequest = { ...secret, delivery: 'file', launchId: undefined, lifetimes: ['day', 'week', 'forever', 'decade'] };
        const prompt = secretPrompt('m1', 'chat-1', files);

        await answerCard(prompt, { kind: 'answer', answers: { value: 'sk_test_1', '@lifetime': 'forever' } }, { secrets: answers });
        await answerCard(prompt, { kind: 'answer', answers: { value: 'sk_test_2', '@lifetime': 'month' } }, { secrets: answers });
        // A lifetime this client does not know is no option, so it never goes out.
        await answerCard(prompt, { kind: 'answer', answers: { value: 'sk_test_3', '@lifetime': 'decade' } }, { secrets: answers });
        // A card from a machine before lifetimes offers none, and its save carries none.
        await answerCard(secretPrompt('m1', 'chat-1', secret), { kind: 'answer', answers: { value: 'sk_test_4', '@lifetime': 'week' } }, { secrets: answers });

        expect(calls).toEqual([
            ['save', 'm1', 'secret-1', { value: 'sk_test_1', lifetime: 'forever' }],
            ['save', 'm1', 'secret-1', { value: 'sk_test_2' }],
            ['save', 'm1', 'secret-1', { value: 'sk_test_3' }],
            ['save', 'm1', 'secret-1', { value: 'sk_test_4' }]
        ]);
    });

    test('blocks, is dated by when the agent asked, and stands for its request', () => {
        expect(isBlockingSubject(card)).toBe(true);
        expect(promptCreatedAt(card)).toBe(9);
        expect(promptIdOf(card)).toBe('secret:chat-1:secret-1');
        expect(ruimtePayloadOf(card)).toBe(secret);
    });
});

describe('a project suggestion card', () => {
    const proposal: ProjectProposal = { proposalId: 'proposal-1', chatId: 'chat-1', name: 'Vinyl shelf', reason: 'It grew', createdAt: 11, expiresAt: 99 };
    const card: PromptSubject = { kind: 'host', nodeId: 'chat-1', prompt: proposalPrompt('m1', 'chat-1', proposal) };

    function proposalMachine(accepted = true) {
        const calls: unknown[][] = [];
        const answers: ProposalAnswers = {
            decline: async (endpointId, proposalId) => {
                calls.push(['decline', endpointId, proposalId]);
                return accepted;
            }
        };
        return { calls, answers };
    }

    test('declines at the machine that holds the card, and a card that is gone is an error', async () => {
        const { calls, answers } = proposalMachine();
        await answerCard(card.prompt, { kind: 'choose', choiceId: 'decline' }, { proposals: answers });
        expect(calls).toEqual([['decline', 'm1', 'proposal-1']]);
        const gone = proposalMachine(false);
        await expect(answerCard(card.prompt, { kind: 'choose', choiceId: 'decline' }, { proposals: gone.answers })).rejects.toThrow('Already answered');
    });

    test('sends nothing for any other choice', async () => {
        const { calls, answers } = proposalMachine();
        await expect(answerCard(card.prompt, { kind: 'choose', choiceId: 'review' }, { proposals: answers })).rejects.toThrow();
        expect(calls).toEqual([]);
    });

    test('blocks, is dated by when the agent suggested, and stands for its proposal', () => {
        expect(isBlockingSubject(card)).toBe(true);
        expect(promptCreatedAt(card)).toBe(11);
        expect(promptIdOf(card)).toBe('project-proposal:chat-1:proposal-1');
        expect(ruimtePayloadOf(card)).toBe(proposal);
    });
});

describe("a launch's approval card", () => {
    const approval: LaunchApproval = {
        requestId: 'card-1',
        projectId: 'p1',
        launchId: 'dev',
        name: 'Dev',
        chatId: 'chat-1',
        held: [{ launchId: 'dev', command: 'bun dev', cwd: '/work/p1' }],
        restart: false,
        changed: false,
        createdAt: 12,
        expiresAt: 3_600_012
    };

    function launchMachine(accepted = true) {
        const calls: unknown[][] = [];
        const answers: LaunchApprovalAnswers = {
            approve: async (endpointId, card) => {
                calls.push(['approve', endpointId, card.requestId]);
                return accepted;
            },
            decline: async (endpointId, requestId) => {
                calls.push(['decline', endpointId, requestId]);
                return accepted;
            }
        };
        return { calls, answers };
    }

    async function answerLaunchCard(answers: LaunchApprovalAnswers, choiceId: string): Promise<void> {
        const putBack = provideLaunchApprovalAnswers(answers);

        try {
            await answerCard(launchApprovalPrompt('remote', approval), { kind: 'choose', choiceId });
        } finally {
            putBack();
        }
    }

    test('a yes approves at the machine that holds the card, Not now declines there, and a card that is gone is an error', async () => {
        const { calls, answers } = launchMachine();

        await answerLaunchCard(answers, PROPOSAL_CONFIRM);
        await answerLaunchCard(answers, SECRET_DECLINE);
        expect(calls).toEqual([
            ['approve', 'remote', 'card-1'],
            ['decline', 'remote', 'card-1']
        ]);
        await expect(answerLaunchCard(launchMachine(false).answers, PROPOSAL_CONFIRM)).rejects.toThrow('Already answered');
    });

    test('blocks, is dated by the held start, and stands for its card, so a card read again is the same card', () => {
        const subject: PromptSubject = { kind: 'host', nodeId: 'launches:p1', prompt: launchApprovalPrompt('local', approval) };

        expect(isBlockingSubject(subject)).toBe(true);
        expect(promptCreatedAt(subject)).toBe(12);
        expect(promptIdOf(subject)).toBe('launch-approval:card-1');
        expect(ruimtePayloadOf(subject)).toBe(approval);
    });
});
