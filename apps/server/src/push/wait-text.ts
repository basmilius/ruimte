import { clipText, pushWaitText, type WaitAsk } from '@ruimte/contracts';
import type { PushWidgetAsk } from '@ruimte/pulsar';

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

/* The oldest request or card a node waits on, with how many more wait behind it. */
function oldestWait(ask: WaitAsk | null, askedAt: number, cards: readonly WaitCard[]): { ask: WaitAsk } | { card: WaitCard; more: number } | null {
    const [oldest] = [...cards].sort((left, right) => left.createdAt - right.createdAt);

    if (oldest === undefined) {
        return ask === null ? null : { ask };
    }

    if (ask !== null && askedAt <= oldest.createdAt) {
        return { ask: { ...ask, more: ask.more + cards.length } };
    }

    return { card: oldest, more: cards.length - 1 + (ask === null ? 0 : ask.more + 1) };
}

/* What a waiting node asks, by its oldest request or card, with how many more wait behind it. */
export function waitText(ask: WaitAsk | null, askedAt: number, cards: readonly WaitCard[]): string {
    const wait = oldestWait(ask, askedAt, cards);

    if (wait === null) {
        return UNKNOWN_WAIT;
    }

    if ('ask' in wait) {
        return pushWaitText(wait.ask);
    }

    return wait.more > 0 ? `${cardText(wait.card)}, and ${wait.more} more` : cardText(wait.card);
}

/* The same for a widget, which words it in the device's language and tells as little. */
export function widgetAsk(ask: WaitAsk | null, askedAt: number, cards: readonly WaitCard[]): PushWidgetAsk | null {
    const wait = oldestWait(ask, askedAt, cards);

    if (wait === null) {
        return null;
    }

    if ('ask' in wait) {
        const { kind, tool, more } = wait.ask;

        return { kind, ...(kind === 'tool' ? { tool: clipText(tool, 80) } : {}), ...(more > 0 ? { more } : {}) };
    }

    const { card, more } = wait;
    const opensAddress = card.kind === 'tunnel' && (card.action === 'add' || card.action === 'on');

    return {
        kind: opensAddress ? 'address' : card.kind,
        ...(card.kind === 'merge' && card.hooks > 0 ? { hooks: card.hooks } : {}),
        ...(more > 0 ? { more } : {})
    };
}
