import { describe, expect, test } from 'bun:test';
import { CHAT_REQUEST_LIMITS, type ChatRequestApproval, type ChatRequestSummary } from '@ruimte/contracts';
import { approvalConfirmation, MAX_SPOKEN_COMMAND, spokenApproval, waitingRequestsOf } from './chat-requests.ts';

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
