import { describe, expect, test } from 'bun:test';
import {
    CHAT_REQUEST_LIMITS,
    VoiceActivityConfirmationSchema,
    type ChatQuestion,
    type ChatRequestApproval,
    type ChatRequestSummary,
    type FromMachine
} from '@ruimte/contracts';
import { answerConfirmation, approvalConfirmation, cardAnswerConfirmation, MAX_SPOKEN_COMMAND, spokenApproval, waitingRequestsOf } from './chat-requests.ts';

function approval(fields: Partial<ChatRequestApproval>): ChatRequestSummary {
    return {
        requestId: 'r1',
        itemId: 'approval-r1',
        kind: 'approval',
        createdAt: 1,
        approval: { toolName: 'Bash', subject: '', description: null, canAllowAlways: true, ...fields }
    };
}

function refusalOf(run: () => unknown): string | undefined {
    try {
        run();
    } catch (e) {
        return (e as { code?: string }).code;
    }
    return undefined;
}

describe('an approval by voice', () => {
    test('a command goes word for word, and one that was cut or runs on too long is only denied', () => {
        expect(spokenApproval(approval({ command: 'git push' }).approval!)).toEqual({ asks: 'Runs: git push', whole: true });
        const confirmation = approvalConfirmation('Builder', 'r1', [approval({ command: 'git push', description: 'Push it' })], 'allow');
        expect(confirmation).toMatchObject({
            title: 'Allow Bash in “Builder”?',
            consequences: ['Runs: git push', 'The agent describes it as: Push it', expect.any(String)]
        });

        for (const request of [approval({ command: 'git push', truncated: true }), approval({ command: 'x'.repeat(MAX_SPOKEN_COMMAND + 1) })]) {
            expect(refusalOf(() => approvalConfirmation('Builder', 'r1', [request], 'allow'))).toBe('approval-not-whole');
            expect(approvalConfirmation('Builder', 'r1', [request], 'deny')).toBeNull();
        }
    });

    test('the longest command, reason and description fit the card of a phone uncut', () => {
        const command = 'x'.repeat(MAX_SPOKEN_COMMAND);
        const reason = 'r'.repeat(CHAT_REQUEST_LIMITS.description);
        const description = 'd'.repeat(CHAT_REQUEST_LIMITS.description);
        const confirmation = approvalConfirmation('Builder', 'r1', [approval({ command, reason, description })], 'allow')!;

        expect(confirmation.consequences).toEqual([
            `Runs: ${command}`,
            `It asks because: ${reason}`,
            `The agent describes it as: ${description}`,
            expect.any(String)
        ]);
        expect(VoiceActivityConfirmationSchema.safeParse({ token: 't', ...confirmation }).success).toBe(true);
    });

    test('a change of one file is allowed by its name; more files, or a tool whose input is not shown whole, are not', () => {
        const whole = (fields: Partial<ChatRequestApproval>) => spokenApproval(approval(fields).approval!).whole;
        const outside = { path: 'linked/a.md', diff: '+a', reason: "linked/a.md leads to /etc/a.md, which lies outside this chat's folders." };
        expect(spokenApproval(approval(outside).approval!)).toEqual({
            asks: `Changes the file linked/a.md. The change itself shows in the app.\nIt asks because: ${outside.reason}`,
            whole: true
        });
        expect(whole({ ...outside, truncated: true })).toBe(true);
        expect(whole({ ...outside, reason: 'x'.repeat(CHAT_REQUEST_LIMITS.description), truncated: true })).toBe(false);
        expect(whole({ toolName: 'Edit', path: 'src/app.ts', diff: '-a\n+b' })).toBe(true);
        expect(whole({ toolName: 'Edit', path: 'src/app.ts', diff: '-a\n+b', files: 2 })).toBe(false);
        expect(whole({ toolName: 'Edit', path: '…long/app.ts', diff: '+b' })).toBe(false);
        expect(whole({ toolName: 'WebFetch', subject: 'example.com' })).toBe(false);
    });

    test('a request that went and a lasting rule are refused', () => {
        expect(refusalOf(() => approvalConfirmation('Builder', 'r2', [approval({ command: 'ls' })], 'allow'))).toBe('unknown-approval');
        expect(refusalOf(() => approvalConfirmation('Builder', 'r1', undefined, 'deny'))).toBe('unknown-approval');
        expect(refusalOf(() => approvalConfirmation('Builder', 'r1', [approval({ command: 'ls' })], 'allow-always'))).toBe('allow-once-only');
    });

    test('a request of a kind this version does not know waits on nothing it can answer', () => {
        expect(waitingRequestsOf([{ requestId: 'x', itemId: 'x', kind: 'later', createdAt: 1 } as unknown as ChatRequestSummary])).toEqual({
            questions: [],
            approvals: []
        });
    });
});

describe('an answer by voice', () => {
    const LAST_LINE = 'The agent goes on with it; an answer cannot be taken back.';

    function confirmationOf(texts: readonly string[], answer: string, confirm = cardAnswerConfirmation) {
        const questions: FromMachine<ChatQuestion>[] = texts.map((question, i) => ({ id: `q${i}`, header: '', question, choices: [], multiSelect: false }));

        return confirm('Builder', questions, new Map(questions.map(({ id }) => [id, answer])));
    }

    test('fits the card of a phone with every question, every answer and the warning', () => {
        const five = Array.from({ length: 5 }, (_, i) => `Question ${i}?`);

        for (const texts of [five, ['why '.repeat(125).trim()], Array.from({ length: 4 }, () => 'which one '.repeat(30).trim())]) {
            const confirmation = confirmationOf(texts, 'Postgres');
            const said = confirmation.consequences.slice(0, -1).join(' ').replaceAll('\n', ' ');

            expect(VoiceActivityConfirmationSchema.safeParse({ token: 't', ...confirmation }).success).toBe(true);
            expect(said).toBe(texts.map((text) => `${text} Answer: “Postgres”.`).join(' '));
            expect(confirmation.consequences.at(-1)).toBe(LAST_LINE);
        }
    });

    test('is refused where the card cannot hold it whole, and asked line by line without a card', () => {
        const texts = Array.from({ length: 4 }, () => 'w'.repeat(CHAT_REQUEST_LIMITS.question));

        expect(refusalOf(() => confirmationOf(texts, 'Postgres'))).toBe('answer-too-long');
        expect(confirmationOf(texts, 'Postgres', answerConfirmation).consequences).toEqual([...texts.map((text) => `${text} Answer: “Postgres”.`), LAST_LINE]);
    });
});
