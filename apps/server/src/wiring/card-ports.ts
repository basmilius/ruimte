import { errorText } from '../error-text.ts';
import type { ProposalChats, ProposalWake } from '../proposal-cards.ts';
import type { AgentsBundle } from './agents.ts';

interface CardPorts {
    chats: ProposalChats;
    answered(chatId: string, wake: ProposalWake): void;
}

/* What a card does to the chat that raised it. The agents are asked per call, since their own wiring makes cards before its chats. */
export function cardPorts(agents: () => Pick<AgentsBundle, 'chats' | 'outboxLink'>): CardPorts {
    return {
        chats: {
            hold: (chatId, key) => void agents().chats.holdForPerson(chatId, key),
            release: (chatId, key) => agents().chats.releaseHold(chatId, key)
        },
        answered: (chatId, wake) =>
            void agents()
                .outboxLink.oweAnswer(chatId, wake)
                .catch((e: unknown) => console.error(`Owing the answer of a card failed: ${errorText(e)}`))
    };
}
