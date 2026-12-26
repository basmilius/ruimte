import type { Timers } from './timers.ts';

/* The pieces the cards of an agent's proposals (a merge, a project, a tunnel change) have in common. */

/* A chat holds at most this many cards, and a machine this many in all. */
export const MAX_CARDS_PER_CHAT = 10;
export const MAX_CARDS = 100;

/* Holds the asking chat at `needs-you` while its card stands, the way a question of its CLI does. */
export interface ProposalChats {
    hold(chatId: string, key: string): void;
    release(chatId: string, key: string): void;
}

/* Owes the chat a turn with the outcome of a person's answer (`deliver-answer`). */
export interface ProposalWake {
    text: string;
    label: string;
}

export interface ProposalCardsOptions {
    chats: ProposalChats;
    answered(chatId: string, wake: ProposalWake): void;
    now?: () => number;
    timers?: Timers;
}

interface Card {
    proposal: { proposalId: string; chatId: string };
}

export function findCard<C extends Card>(cards: ReadonlyMap<string, C>, proposalId: string): C | undefined {
    return [...cards.values()].find((card) => card.proposal.proposalId === proposalId);
}

/* Whether a new card of this chat, in place of `standing` if it has one, would pass a limit. */
export function cardLimitReached(cards: ReadonlyMap<string, Card>, chatId: string, standing: Card | undefined): boolean {
    const ofChat = [...cards.values()].filter((card) => card.proposal.chatId === chatId && card !== standing).length;
    const others = cards.size - (standing === undefined ? 0 : 1);

    return ofChat >= MAX_CARDS_PER_CHAT || others >= MAX_CARDS;
}

/* The cards of a chat that no person is answering right now. */
export function idleCardsOf<C extends Card & { confirming: boolean }>(cards: ReadonlyMap<string, C>, chatId: string): C[] {
    return [...cards.values()].filter((card) => card.proposal.chatId === chatId && !card.confirming);
}
