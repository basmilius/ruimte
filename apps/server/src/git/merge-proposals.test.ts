import { beforeEach, describe, expect, test } from 'bun:test';
import type { ChatEvent, MergeProposal } from '@ruimte/contracts';
import { cardFakes, chatEvent, type CardFakes } from '../testing/card-fakes.ts';
import { MERGE_PROPOSAL_CARD_MS, MergeProposals, type MergeProposalAsk } from './merge-proposals.ts';
import { GitError } from './run.ts';

let timers: CardFakes['timers'];
let heldKeys: CardFakes['heldKeys'];
let published: MergeProposal[][];
let woken: CardFakes['woken'];
let digestNow: string;
let merged: Array<{ path: string; digest: string }>;
let mergeOutcome: Promise<{ summary: string }>;
let proposals: MergeProposals;

function ask(path = '/work/lexer'): MergeProposalAsk {
    return {
        chatId: 'chat-lead',
        path,
        branch: 'lexer',
        into: 'main',
        target: '/work/repo',
        strategy: 'merge',
        hooks: [{ name: 'post-merge', events: ['post-merge'], path: '/work/repo/.git/hooks/post-merge' }],
        digest: 'first',
        worktree: { path, tests: {} },
        readWorktree: async () => ({
            path,
            size: { files: 1, added: 2, deleted: 0 },
            tests: { pending: { state: 'running', launchId: 'tests', name: 'Unit tests' } }
        }),
        reread: async () => digestNow,
        run: (digest) => {
            merged.push({ path, digest });

            return mergeOutcome;
        }
    };
}

beforeEach(() => {
    const fakes = cardFakes();

    ({ timers, woken, heldKeys } = fakes);
    published = [];
    digestNow = 'first';
    merged = [];
    mergeOutcome = Promise.resolve({ summary: 'Merged lexer into main.' });
    proposals = new MergeProposals(fakes.ports);
    proposals.subscribe('client', (event) => {
        if (event.event === 'git.mergeProposals') {
            published.push(event.payload.proposals);
        }
    });
});

describe('MergeProposals', () => {
    test('a card holds its chat and answers waiting at once, and asking again for the worktree replaces it', () => {
        const first = proposals.ask(ask());
        const second = proposals.ask(ask());

        expect(first.outcome).toBe('waiting');
        expect(second.proposalId).not.toBe(first.proposalId);
        expect(proposals.list().map((card) => card.proposalId)).toEqual([second.proposalId]);
        expect(heldKeys('chat-lead')).toEqual([`merge-proposal:${second.proposalId}`]);
        expect(published.at(-1)).toMatchObject([
            { branch: 'lexer', into: 'main', target: '/work/repo', stale: false, expiresAt: 1_000 + MERGE_PROPOSAL_CARD_MS }
        ]);
    });

    test('a run in the worktree shows on its card, and on no other', async () => {
        proposals.ask(ask());
        proposals.ask(ask('/work/parser'));
        expect(proposals.list().map((card) => card.worktree)).toEqual([
            { path: '/work/lexer', tests: {} },
            { path: '/work/parser', tests: {} }
        ]);

        await proposals.refresh('/work/lexer');

        expect(published.at(-1)?.map((card) => card.worktree?.tests?.pending?.state)).toEqual(['running', undefined]);
    });

    test('a confirm runs the merge held to the digest it read, takes the card down and wakes the chat once with the outcome', async () => {
        const { proposalId } = proposals.ask(ask());

        expect(await proposals.confirm(proposalId)).toBe(true);
        await mergeOutcome;

        expect(merged).toEqual([{ path: '/work/lexer', digest: 'first' }]);
        expect(proposals.list()).toEqual([]);
        expect(heldKeys('chat-lead')).toEqual([]);
        expect(woken).toEqual([
            {
                chatId: 'chat-lead',
                text: 'Confirmed: merge lexer into main. Merged lexer into main. The worktree and its branch stay until a person removes them.',
                label: 'Merge: confirmed'
            }
        ]);
        expect(await proposals.confirm(proposalId)).toBe(false);
    });

    test('a merge refused after the confirm wakes the chat once with why', async () => {
        const refused = Promise.withResolvers<{ summary: string }>();
        mergeOutcome = refused.promise;
        const { proposalId } = proposals.ask(ask());

        await proposals.confirm(proposalId);
        refused.reject(new GitError('merge-conflict', 'Merging lexer into main conflicts in 1 file: a.txt. The merge was taken back.'));
        await refused.promise.catch(() => undefined);

        expect(woken).toEqual([
            {
                chatId: 'chat-lead',
                text: 'Confirmed: merge lexer into main, but the merge was refused: Merging lexer into main conflicts in 1 file: a.txt. The merge was taken back.',
                label: 'Merge: refused'
            }
        ]);
    });

    test('a hook that changed since the card makes the confirm refuse and the card stale, and its decline wakes nothing', async () => {
        const { proposalId } = proposals.ask(ask());
        digestNow = 'changed';

        await expect(proposals.confirm(proposalId)).rejects.toMatchObject({ code: 'proposal-stale' });
        await expect(proposals.confirm(proposalId)).rejects.toMatchObject({ code: 'proposal-stale' });

        expect(merged).toEqual([]);
        expect(proposals.list()).toMatchObject([{ proposalId, stale: true }]);
        expect(proposals.decline(proposalId)).toBe(true);
        expect(proposals.list()).toEqual([]);
        expect(woken).toEqual([]);
    });

    test('a merge that can no longer start refuses the confirm and leaves the card for another answer', async () => {
        const failing = { ...ask(), reread: () => Promise.reject(new GitError('target-dirty', '/work/repo has uncommitted changes of its own')) };
        const { proposalId } = proposals.ask(failing);

        await expect(proposals.confirm(proposalId)).rejects.toMatchObject({ code: 'target-dirty' });

        expect(merged).toEqual([]);
        expect(proposals.list()).toMatchObject([{ proposalId, stale: false }]);
        expect(woken).toEqual([]);
    });

    test('a card that expired, or whose chat went, while its confirm was checked goes once that confirm fails', async () => {
        const runOut = (): void => timers.advance(MERGE_PROPOSAL_CARD_MS);
        const exit = (): void => proposals.observe(chatEvent('chat-lead', { type: 'info', info: { status: 'exited' } } as ChatEvent));

        for (const end of [runOut, exit]) {
            const checked = Promise.withResolvers<string>();
            const { proposalId } = proposals.ask({ ...ask(), reread: () => checked.promise });
            const confirming = proposals.confirm(proposalId);

            end();
            expect(proposals.list()).toHaveLength(1);
            checked.reject(new GitError('target-dirty', '/work/repo has uncommitted changes of its own'));

            await expect(confirming).rejects.toMatchObject({ code: 'target-dirty' });
            expect(proposals.list()).toEqual([]);
            expect(published.at(-1)).toEqual([]);
            expect(heldKeys('chat-lead')).toEqual([]);
        }
    });

    test('a decline wakes the chat once and merges nothing', () => {
        const { proposalId } = proposals.ask(ask());

        expect(proposals.decline(proposalId)).toBe(true);
        expect(proposals.decline(proposalId)).toBe(false);

        expect(merged).toEqual([]);
        expect(heldKeys('chat-lead')).toEqual([]);
        expect(woken).toEqual([
            { chatId: 'chat-lead', text: 'Declined: merge lexer into main with the hooks it would run. Nothing was merged.', label: 'Merge: declined' }
        ]);
    });

    test('a card nobody answers expires and wakes nothing', () => {
        const { proposalId } = proposals.ask(ask());

        timers.advance(MERGE_PROPOSAL_CARD_MS);

        expect(proposals.list()).toEqual([]);
        expect(heldKeys('chat-lead')).toEqual([]);
        expect(woken).toEqual([]);
        expect(proposals.decline(proposalId)).toBe(false);
    });

    test('a chat that exits takes its cards along', () => {
        proposals.ask(ask('/work/lexer'));
        proposals.ask(ask('/work/parser'));

        proposals.observe(chatEvent('chat-lead', { type: 'info', info: { status: 'exited' } } as ChatEvent));

        expect(proposals.list()).toEqual([]);
        expect(heldKeys('chat-lead')).toEqual([]);
        expect(woken).toEqual([]);
    });
});
