import { randomUUID } from 'node:crypto';
import { CodedError } from '@adecore/agents';
import type { MergeHook, MergeProposal, MergeProposalStrategy } from '@ruimte/contracts';
import { ClientSinks } from '../client-sinks.ts';
import { errorText } from '../error-text.ts';
import { realTimers, type Timers } from '../timers.ts';
import type { SessionEvent, SessionSink } from '../wire.ts';

/* A card about code the repository would run is decided on now; an agent that still wants the merge asks again. */
export const MERGE_PROPOSAL_CARD_MS = 60 * 60_000;

const MAX_CARDS_PER_CHAT = 10;
const MAX_CARDS = 100;

export interface MergeProposalAsk {
    chatId: string;
    /* The worktree; a chat has one card per worktree, and asking again replaces it. */
    path: string;
    branch: string;
    into: string;
    target: string;
    strategy: MergeProposalStrategy;
    hooks: MergeHook[];
    digest: string;
    /* Reads the hooks of the merge again and answers their digest; throws when the merge could no longer start. */
    reread(): Promise<string>;
    /* Runs the merge, held to the hooks of this digest; throws its refusal, a conflict it took back included. */
    run(digest: string): Promise<{ summary: string }>;
}

export interface MergeProposalAnswer {
    proposalId: string;
    outcome: 'waiting';
}

/* Holds the asking chat at `needs-you` while its card stands, the way a question of its CLI does. */
interface ProposalChats {
    hold(chatId: string, key: string): void;
    release(chatId: string, key: string): void;
}

interface MergeProposalsOptions {
    chats: ProposalChats;
    /* Owes the chat a turn with the outcome of a person's answer (`deliver-answer`); absent in a test that only reads the cards. */
    answered?(chatId: string, wake: { text: string; label: string }): void;
    now?: () => number;
    timers?: Timers;
    cardMs?: number;
}

interface Pending {
    proposal: MergeProposal;
    ask: MergeProposalAsk;
    confirming: boolean;
    cancelExpiry: () => void;
}

function mergeWords({ strategy, branch, into }: Pick<MergeProposal, 'strategy' | 'branch' | 'into'>): string {
    switch (strategy) {
        case 'merge':
            return `merge ${branch} into ${into}`;
        case 'squash':
            return `squash ${branch} into ${into}`;
        case 'rebase':
            return `rebase ${branch} onto ${into}`;
    }
}

/* The turn that tells the chat how the person answered its card and, after a confirm, how the merge ended. */
export function mergeWake(
    proposal: Pick<MergeProposal, 'strategy' | 'branch' | 'into'>,
    outcome: { declined: true } | { merged: string } | { refused: string }
): { text: string; label: string } {
    const words = mergeWords(proposal);

    if ('declined' in outcome) {
        return { text: `Declined: ${words} with the hooks it would run. Nothing was merged.`, label: 'Merge: declined' };
    }

    if ('refused' in outcome) {
        return { text: `Confirmed: ${words}, but the merge was refused: ${outcome.refused}`, label: 'Merge: refused' };
    }

    return {
        text: `Confirmed: ${words}. ${outcome.merged} The worktree and its branch stay until a person removes them.`,
        label: 'Merge: confirmed'
    };
}

function keyOf(chatId: string, path: string): string {
    return JSON.stringify([chatId, path]);
}

function holdKeyOf(proposalId: string): string {
    return `merge-proposal:${proposalId}`;
}

function staleError(proposal: MergeProposal): CodedError<string> {
    return new CodedError(
        'proposal-stale',
        `A hook changed since the agent asked to ${mergeWords(proposal)}, so nothing was merged. Decline this and ask the agent again.`
    );
}

/*
 * The cards in which an agent below Full access asks to merge a worktree whose merge would run hooks of the repository.
 * Nothing runs until a person confirms; the confirm reads the hooks again and refuses, the card gone stale, when one
 * changed since the card named them. The call never waits for the person: a confirm wakes the chat once with how the
 * merge ended, a decline once with the no, and a card that went stale or expired wakes nothing.
 */
export class MergeProposals {
    private readonly chats: ProposalChats;
    private readonly answered: (chatId: string, wake: { text: string; label: string }) => void;
    private readonly now: () => number;
    private readonly timers: Timers;
    private readonly cardMs: number;
    private readonly sinks = new ClientSinks();
    private readonly pending = new Map<string, Pending>();

    constructor(options: MergeProposalsOptions) {
        this.chats = options.chats;
        this.answered = options.answered ?? (() => undefined);
        this.now = options.now ?? Date.now;
        this.timers = options.timers ?? realTimers;
        this.cardMs = options.cardMs ?? MERGE_PROPOSAL_CARD_MS;
    }

    subscribe(clientId: string, sink: SessionSink): () => void {
        return this.sinks.subscribe(clientId, sink);
    }

    /* Raises the card, in place of the one that stands for the worktree, and answers `waiting` at once. */
    ask(ask: MergeProposalAsk): MergeProposalAnswer {
        const key = keyOf(ask.chatId, ask.path);
        const standing = this.pending.get(key);

        if (standing?.confirming === true) {
            throw new CodedError('proposal-busy', `A person just confirmed the merge of ${ask.branch}; wait for its outcome`);
        }

        const ofChat = [...this.pending.values()].filter((pending) => pending.proposal.chatId === ask.chatId && pending !== standing).length;
        const others = this.pending.size - (standing === undefined ? 0 : 1);

        if (ofChat >= MAX_CARDS_PER_CHAT || others >= MAX_CARDS) {
            throw new CodedError('too-many-proposals', `At most ${MAX_CARDS_PER_CHAT} merges of a chat wait for a person at once`);
        }

        const now = this.now();
        const pending: Pending = {
            proposal: {
                proposalId: randomUUID(),
                chatId: ask.chatId,
                branch: ask.branch,
                into: ask.into,
                target: ask.target,
                strategy: ask.strategy,
                hooks: ask.hooks,
                stale: false,
                createdAt: now,
                expiresAt: now + this.cardMs
            },
            ask,
            confirming: false,
            cancelExpiry: () => undefined
        };

        // The new card holds the chat before the one it replaces lets go, so the chat never reads as free in between.
        this.chats.hold(ask.chatId, holdKeyOf(pending.proposal.proposalId));

        // A confirm already on its way for the old id answers false instead of running hooks the person never read.
        if (standing !== undefined) {
            this.close(standing);
        }

        pending.cancelExpiry = this.timers.set(() => {
            if (!pending.confirming) {
                this.settle(pending);
            }
        }, this.cardMs);
        this.pending.set(key, pending);
        this.publish();

        return { proposalId: pending.proposal.proposalId, outcome: 'waiting' };
    }

    list(): MergeProposal[] {
        return [...this.pending.values()].map((pending) => ({ ...pending.proposal })).sort((left, right) => left.createdAt - right.createdAt);
    }

    /*
     * A person's yes. False when the card is gone already. The hooks are read again first: a card whose hooks changed
     * goes stale and refuses, and one whose merge can no longer start throws why and stays. Otherwise the card goes,
     * the merge starts, and the chat hears how it ended.
     */
    async confirm(proposalId: string): Promise<boolean> {
        const pending = this.find(proposalId);

        if (pending === undefined) {
            return false;
        }

        if (pending.confirming) {
            throw new CodedError('proposal-busy', `Ruimte is already checking the merge of ${pending.proposal.branch}`);
        }

        if (pending.proposal.stale) {
            throw staleError(pending.proposal);
        }

        pending.confirming = true;
        let digest: string;

        try {
            digest = await pending.ask.reread();
        } finally {
            pending.confirming = false;
        }

        if (digest !== pending.ask.digest) {
            pending.proposal.stale = true;
            this.publish();

            throw staleError(pending.proposal);
        }

        const { chatId } = pending.proposal;

        this.settle(pending);

        pending.ask.run(digest).then(
            (result) => this.answered(chatId, mergeWake(pending.proposal, { merged: result.summary })),
            (e: unknown) => this.answered(chatId, mergeWake(pending.proposal, { refused: errorText(e) }))
        );

        return true;
    }

    /* A person's no, which wakes the chat unless the card went stale. False when the card is gone already. */
    decline(proposalId: string): boolean {
        const pending = this.find(proposalId);

        if (pending === undefined || pending.confirming) {
            return false;
        }

        this.settle(pending);

        if (!pending.proposal.stale) {
            this.answered(pending.proposal.chatId, mergeWake(pending.proposal, { declined: true }));
        }

        return true;
    }

    /* The chat stopped running or is gone: nobody is left to hear an answer. */
    forget(chatId: string): void {
        const own = [...this.pending.values()].filter((pending) => pending.proposal.chatId === chatId && !pending.confirming);

        for (const pending of own) {
            this.close(pending);
        }

        if (own.length > 0) {
            this.publish();
        }
    }

    observe(event: SessionEvent): void {
        if (event.event !== 'chat.event') {
            return;
        }

        const { chatId, event: chat } = event.payload;

        if ((chat.type === 'info' || chat.type === 'reset') && chat.info.status === 'exited') {
            this.forget(chatId);
        }
    }

    private find(proposalId: string): Pending | undefined {
        return [...this.pending.values()].find((pending) => pending.proposal.proposalId === proposalId);
    }

    private close(pending: Pending): void {
        const key = keyOf(pending.proposal.chatId, pending.ask.path);

        if (this.pending.get(key) !== pending) {
            return;
        }

        pending.cancelExpiry();
        this.pending.delete(key);
        this.chats.release(pending.proposal.chatId, holdKeyOf(pending.proposal.proposalId));
    }

    private settle(pending: Pending): void {
        this.close(pending);
        this.publish();
    }

    private publish(): void {
        this.sinks.emit({ event: 'git.mergeProposals', payload: { proposals: this.list() } });
    }
}
