import { describe, expect, test } from 'bun:test';
import { isBlockingSubject, promptCreatedAt, promptIdOf, type PromptSubject } from '@adecore/agents-react/prompts';
import type { ComputerApprovalChoice, LaunchApproval, ProjectProposal, SecretRequest } from '@ruimte/contracts';
import {
    answerRuimtePrompt,
    computerPrompt,
    launchApprovalPrompt,
    PROPOSAL_CONFIRM,
    proposalPrompt,
    approveWithAction,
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

const NO_SECRETS = secretMachine().answers;

describe('a computer use card', () => {
    const card: PromptSubject = { kind: 'host', nodeId: 'chat-1', prompt: computerPrompt('chat-1', request) };

    test('answers the machine with the choice, and a card that is gone is an error', async () => {
        const { calls, answer } = machine();
        const prompt = computerPrompt('chat-1', request);
        await answerRuimtePrompt(prompt, { kind: 'choose', choiceId: 'always' }, answer, NO_SECRETS);
        expect(calls).toEqual([['computer-1', 'always']]);
        await expect(answerRuimtePrompt(prompt, { kind: 'choose', choiceId: 'once' }, machine(false).answer, NO_SECRETS)).rejects.toThrow('Already answered');
        await expect(answerRuimtePrompt(prompt, { kind: 'choose', choiceId: 'allow' }, answer, NO_SECRETS)).rejects.toThrow();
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
        await expect(answerRuimtePrompt(waitingPrompt('terminal-1', 1), { kind: 'choose', choiceId: 'allow' }, answer, NO_SECRETS)).rejects.toThrow();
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
        await answerRuimtePrompt(prompt, { kind: 'answer', answers: { value: 'sk_test_1' } }, machine().answer, answers);
        await answerRuimtePrompt(prompt, { kind: 'choose', choiceId: 'decline' }, machine().answer, answers);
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

        await expect(answerRuimtePrompt(prompt, { kind: 'answer', answers: { EMAIL: 'me@example.com' } }, machine().answer, answers)).rejects.toThrow();
        await answerRuimtePrompt(prompt, { kind: 'answer', answers: { EMAIL: 'me@example.com', PASSWORD: 'hunter2' } }, machine().answer, answers);
        expect(calls).toEqual([['save', 'm1', 'secret-1', { values: { EMAIL: 'me@example.com', PASSWORD: 'hunter2' } }]]);
    });

    test('an empty value sends nothing, and a card that is gone is an error', async () => {
        const { calls, answers } = secretMachine(false);
        const prompt = secretPrompt('m1', 'chat-1', secret);
        await expect(answerRuimtePrompt(prompt, { kind: 'answer', answers: { value: '' } }, machine().answer, answers)).rejects.toThrow();
        expect(calls).toEqual([]);
        await expect(answerRuimtePrompt(prompt, { kind: 'choose', choiceId: 'decline' }, machine().answer, answers)).rejects.toThrow('Already answered');
    });

    test('a file card saves with the lifetime the person picked, when it offers that one', async () => {
        const { calls, answers } = secretMachine();
        const files: SecretRequest = { ...secret, delivery: 'file', launchId: undefined, lifetimes: ['day', 'week', 'forever', 'decade'] };
        const prompt = secretPrompt('m1', 'chat-1', files);

        await answerRuimtePrompt(prompt, { kind: 'answer', answers: { value: 'sk_test_1', '@lifetime': 'forever' } }, machine().answer, answers);
        await answerRuimtePrompt(prompt, { kind: 'answer', answers: { value: 'sk_test_2', '@lifetime': 'month' } }, machine().answer, answers);
        // A lifetime this client does not know is no option, so it never goes out.
        await answerRuimtePrompt(prompt, { kind: 'answer', answers: { value: 'sk_test_3', '@lifetime': 'decade' } }, machine().answer, answers);
        // A card from a machine before lifetimes offers none, and its save carries none.
        await answerRuimtePrompt(
            secretPrompt('m1', 'chat-1', secret),
            { kind: 'answer', answers: { value: 'sk_test_4', '@lifetime': 'week' } },
            machine().answer,
            answers
        );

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
        await answerRuimtePrompt(card.prompt, { kind: 'choose', choiceId: 'decline' }, machine().answer, NO_SECRETS, answers);
        expect(calls).toEqual([['decline', 'm1', 'proposal-1']]);
        const gone = proposalMachine(false);
        await expect(answerRuimtePrompt(card.prompt, { kind: 'choose', choiceId: 'decline' }, machine().answer, NO_SECRETS, gone.answers)).rejects.toThrow(
            'Already answered'
        );
    });

    test('sends nothing for any other choice', async () => {
        const { calls, answers } = proposalMachine();
        await expect(answerRuimtePrompt(card.prompt, { kind: 'choose', choiceId: 'review' }, machine().answer, NO_SECRETS, answers)).rejects.toThrow();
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
            approve: async (endpointId, card, others) => {
                calls.push(['approve', endpointId, card.requestId, ...(others ?? [])]);
                return accepted;
            },
            sourceWaiting: async () => [],
            decline: async (endpointId, requestId) => {
                calls.push(['decline', endpointId, requestId]);
                return accepted;
            }
        };
        return { calls, answers };
    }

    test('a yes approves at the machine that holds the card, Not now declines there, and a card that is gone is an error', async () => {
        const { calls, answers } = launchMachine();
        const prompt = launchApprovalPrompt('remote', approval);

        await answerRuimtePrompt(
            prompt,
            { kind: 'choose', choiceId: PROPOSAL_CONFIRM },
            machine().answer,
            NO_SECRETS,
            undefined,
            undefined,
            undefined,
            answers
        );
        await answerRuimtePrompt(prompt, { kind: 'choose', choiceId: SECRET_DECLINE }, machine().answer, NO_SECRETS, undefined, undefined, undefined, answers);
        expect(calls).toEqual([
            ['approve', 'remote', 'card-1'],
            ['decline', 'remote', 'card-1']
        ]);
        await expect(
            answerRuimtePrompt(
                prompt,
                { kind: 'choose', choiceId: PROPOSAL_CONFIRM },
                machine().answer,
                NO_SECRETS,
                undefined,
                undefined,
                undefined,
                launchMachine(false).answers
            )
        ).rejects.toThrow('Already answered');
    });

    test('a yes to more of the source names each launch the person read with the digest of what they read', async () => {
        const { calls, answers } = launchMachine();
        const others = [
            { launchId: 'dev.harbor:compose:web', digest: 'a1' },
            { launchId: 'dev.harbor:compose:api', digest: 'b2' }
        ];

        await answerRuimtePrompt(
            launchApprovalPrompt('remote', approval),
            approveWithAction(others),
            machine().answer,
            NO_SECRETS,
            undefined,
            undefined,
            undefined,
            answers
        );

        expect(calls).toEqual([['approve', 'remote', 'card-1', ...others]]);
    });

    test('answers through what the workspace handed in when no answers are given', async () => {
        const { calls, answers } = launchMachine();
        const putBack = provideLaunchApprovalAnswers(answers);

        try {
            await answerRuimtePrompt(launchApprovalPrompt('local', approval), { kind: 'choose', choiceId: PROPOSAL_CONFIRM }, machine().answer, NO_SECRETS);
        } finally {
            putBack();
        }
        expect(calls).toEqual([['approve', 'local', 'card-1']]);
    });

    test('blocks, is dated by the held start, and stands for its card, so a card read again is the same card', () => {
        const subject: PromptSubject = { kind: 'host', nodeId: 'launches:p1', prompt: launchApprovalPrompt('local', approval) };

        expect(isBlockingSubject(subject)).toBe(true);
        expect(promptCreatedAt(subject)).toBe(12);
        expect(promptIdOf(subject)).toBe('launch-approval:card-1');
        expect(ruimtePayloadOf(subject)).toBe(approval);
    });
});
