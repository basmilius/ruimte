import { pushWaitText, type WaitAsk } from '@ruimte/contracts';

/* A card of Ruimte's own that holds a chat at `needs-you`, without any of what it asks about. */
export type WaitCard = { createdAt: number } & (
    | { kind: 'merge'; hooks: number }
    | { kind: 'tunnel'; action: string }
    | { kind: 'launch' }
    | { kind: 'secret' }
    | { kind: 'project' }
);

const UNKNOWN_WAIT = 'The agent needs your attention.';

/* The kind alone, since anyone near a lock screen reads it: never a branch, a command, an address or a name. */
function cardText(card: WaitCard): string {
    switch (card.kind) {
        case 'merge':
            return card.hooks === 0 ? 'Wants to merge a branch' : `Wants to merge, runs ${card.hooks} ${card.hooks === 1 ? 'hook' : 'hooks'}`;
        case 'launch':
            return 'Wants to start a launch';
        case 'secret':
            return 'Asks for a secret';
        case 'tunnel':
            return card.action === 'add' || card.action === 'on' ? 'Wants to open a public address' : 'Wants to change a tunnel';
        case 'project':
            return 'Suggests a project';
    }
}

/* What a waiting node asks, by its oldest request or card, with how many more wait behind it. */
export function waitText(ask: WaitAsk | null, askedAt: number, cards: readonly WaitCard[]): string {
    const [oldest] = [...cards].sort((left, right) => left.createdAt - right.createdAt);

    if (oldest === undefined) {
        return ask === null ? UNKNOWN_WAIT : pushWaitText(ask);
    }

    if (ask !== null && askedAt <= oldest.createdAt) {
        return pushWaitText({ ...ask, more: ask.more + cards.length });
    }

    const more = cards.length - 1 + (ask === null ? 0 : ask.more + 1);

    return more > 0 ? `${cardText(oldest)}, and ${more} more` : cardText(oldest);
}
