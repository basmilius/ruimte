import type { ChatEvent } from '@ruimte/contracts';
import { ManualTimers } from '../computer/computer-test-helpers.ts';
import type { ProposalChats, ProposalWake } from '../proposal-cards.ts';
import type { SessionEvent } from '../wire.ts';

export interface CardFakes {
    timers: ManualTimers;
    woken: Array<{ chatId: string } & ProposalWake>;
    heldKeys(chatId: string): string[];

    /* What every kind of card is built on: the chats it holds and wakes, and the clock. */
    ports: { chats: ProposalChats; answered(chatId: string, wake: ProposalWake): void; now(): number; timers: ManualTimers };
}

export function cardFakes(): CardFakes {
    const timers = new ManualTimers();
    const holds = new Map<string, Set<string>>();
    const woken: CardFakes['woken'] = [];

    return {
        timers,
        woken,
        heldKeys: (chatId) => [...(holds.get(chatId) ?? [])],
        ports: {
            chats: {
                hold: (chatId, key) => holds.set(chatId, new Set([...(holds.get(chatId) ?? []), key])),
                release: (chatId, key) => holds.get(chatId)?.delete(key)
            },
            answered: (chatId, wake) => woken.push({ chatId, ...wake }),
            now: () => timers.now,
            timers
        }
    };
}

export function chatEvent(chatId: string, event: ChatEvent): SessionEvent {
    return { event: 'chat.event', payload: { chatId, event } } as SessionEvent;
}
