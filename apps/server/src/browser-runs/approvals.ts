import { randomUUID } from 'node:crypto';
import type { Clock } from '@adecore/agents/coordination';
import type { BrowserRunApproval } from '@ruimte/contracts';
import type { ProposalChats } from '../proposal-cards.ts';

/* How long a card stands after the agent last called: long enough to answer after a coffee, short enough that a card for an agent that gave up goes. */
export const CARD_MS = 10 * 60_000;

export interface ChatPlace {
    nodeTitle: string | null;
    projectId: string | null;
    projectName: string | null;
}

interface Asking {
    sessionId: string;
    nodeId: string;
    host: string;
    describe(): Promise<ChatPlace>;
    settle(outcome: 'allowed' | 'declined' | 'lapsed'): void;
}

interface Card {
    approval: BrowserRunApproval;
    settle: Asking['settle'];
    timer: unknown;
}

interface BrowserRunApprovalsOptions {
    clock: Clock;
    /* Holds the chat at `needs-you` while its card stands. Nothing wakes it: the call that waits goes on by itself. */
    chats: ProposalChats;
    changed(): void;
}

/* The cards that ask a person whether a session may reach public addresses: one per session, and the first answer settles it. */
export class BrowserRunApprovals {
    private readonly clock: Clock;
    private readonly chats: ProposalChats;
    private readonly changed: () => void;
    private readonly cards = new Map<string, Card>();

    constructor({ clock, chats, changed }: BrowserRunApprovalsOptions) {
        this.clock = clock;
        this.chats = chats;
        this.changed = changed;
    }

    list(): BrowserRunApproval[] {
        return [...this.cards.values()].map((card) => card.approval).toSorted((a, b) => a.createdAt - b.createdAt);
    }

    /* Raises the card of a session, or leaves the one that stands. */
    ask({ sessionId, nodeId, host, describe, settle }: Asking): void {
        if (this.cards.has(sessionId)) {
            return;
        }
        const now = this.clock.now();
        const card: Card = {
            approval: {
                requestId: randomUUID(),
                sessionId,
                nodeId,
                nodeTitle: null,
                projectId: null,
                projectName: null,
                host,
                createdAt: now,
                expiresAt: now + CARD_MS
            },
            settle,
            timer: this.expireLater(sessionId)
        };
        this.cards.set(sessionId, card);
        this.chats.hold(nodeId, this.keyOf(sessionId));
        // The names are read from disk, and the card goes out once with them rather than twice.
        const publish = (place: ChatPlace | null): void => {
            if (this.cards.get(sessionId) === card) {
                card.approval = { ...card.approval, ...place };
                this.changed();
            }
        };
        describe().then(publish, () => publish(null));
    }

    /* A person's answer. False when the card is gone already, which tells a second client it lost the race. */
    answer(requestId: string, allow: boolean): boolean {
        const found = [...this.cards].find(([, card]) => card.approval.requestId === requestId);
        if (found === undefined) {
            return false;
        }
        this.close(found[0], allow ? 'allowed' : 'declined');
        return true;
    }

    /* The agent called again, so its card stands for longer. */
    touch(sessionId: string): void {
        const card = this.cards.get(sessionId);
        if (card === undefined) {
            return;
        }
        this.clock.clearTimeout(card.timer);
        card.timer = this.expireLater(sessionId);
        card.approval = { ...card.approval, expiresAt: this.clock.now() + CARD_MS };
        this.changed();
    }

    /* Takes the card of a session down: it ended, or it needs no answer any more. */
    drop(sessionId: string): void {
        if (this.cards.has(sessionId)) {
            this.close(sessionId, 'lapsed');
        }
    }

    private expireLater(sessionId: string): unknown {
        return this.clock.setTimeout(() => this.drop(sessionId), CARD_MS);
    }

    private close(sessionId: string, outcome: 'allowed' | 'declined' | 'lapsed'): void {
        const card = this.cards.get(sessionId)!;
        this.cards.delete(sessionId);
        this.clock.clearTimeout(card.timer);
        this.chats.release(card.approval.nodeId, this.keyOf(sessionId));
        card.settle(outcome);
        this.changed();
    }

    private keyOf(sessionId: string): string {
        return `browser-run:${sessionId}`;
    }
}
