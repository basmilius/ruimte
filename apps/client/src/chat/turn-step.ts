import { jumpToTimelineTurn } from '@adecore/agents-react/chat';
import { useChats, type ChatState } from '@adecore/agents-react/state';

type Structure = ChatState['structure'];

function turnIdOf(item: Structure[string] | undefined): string | null {
    return item !== undefined && 'turnId' in item && typeof item.turnId === 'string' ? item.turnId : null;
}

/* The turns of the thread on screen, first to last; a turn counts once, at the first row it has. */
export function turnsOf(order: readonly string[], structure: Structure): string[] {
    const turns = new Set<string>();

    for (const id of order) {
        const turn = turnIdOf(structure[id]);

        if (turn !== null) {
            turns.add(turn);
        }
    }

    return [...turns];
}

/* The turn a row belongs to: an item's own, or the row that opens or folds a turn, which no item stands behind. */
function turnOfRow(rowId: string, turns: readonly string[], structure: Structure): string | null {
    return turnIdOf(structure[rowId]) ?? turns.find((turn) => rowId === `start-${turn}` || rowId === `fold-${turn}`) ?? null;
}

/* The turn of the first row that still shows below the top of the thread, or null when no row tells. */
export function turnInView(scroller: HTMLElement, turns: readonly string[], structure: Structure): string | null {
    const top = scroller.getBoundingClientRect().top;

    for (const row of scroller.querySelectorAll<HTMLElement>('[data-item-id]')) {
        if (row.getBoundingClientRect().bottom <= top) {
            continue;
        }

        const turn = turnOfRow(row.dataset.itemId ?? '', turns, structure);

        if (turn !== null) {
            return turn;
        }
    }

    return null;
}

/* The turn beside `current`; without one in view, backwards starts from the last turn and forwards has nowhere to go. */
export function adjacentTurn(turns: readonly string[], current: string | null, direction: -1 | 1): string | null {
    if (current === null) {
        return direction === -1 ? (turns.at(-1) ?? null) : null;
    }

    const at = turns.indexOf(current);

    return at === -1 ? null : (turns[at + direction] ?? null);
}

function scrollerOf(chatId: string): HTMLElement | null {
    const id = CSS.escape(chatId);

    return document.querySelector<HTMLElement>(`[data-node-id="${id}"] .chat-scroll, [data-split-cell][data-view-id="${id}"] .chat-scroll`);
}

/* Scrolls the thread to the prompt of the turn before or after the one at its top; false when there is none that way. */
export function stepChatTurn(key: string, chatId: string, direction: -1 | 1): boolean {
    const chat = useChats.getState().byKey[key];

    if (chat === undefined) {
        return false;
    }

    const turns = turnsOf(chat.order, chat.structure);
    const scroller = scrollerOf(chatId);
    const current = scroller === null ? null : turnInView(scroller, turns, chat.structure);
    const target = adjacentTurn(turns, current, direction);

    if (target === null) {
        return false;
    }

    jumpToTimelineTurn(key, target, 'prompt');

    return true;
}
