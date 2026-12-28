import type { ChatState } from '@adecore/agents-react/state';

type Item = ChatState['items'][string];

/* How long an answer stands over the prompt box once the chat is done. */
const FRESH_MS = 10 * 60_000;

/* What the chat last said to the person, or null while nothing was said since their last message. */
export function latestAnswerOf(chat: Pick<ChatState, 'items' | 'order'> | undefined): Item | null {
    for (const id of [...(chat?.order ?? [])].reverse()) {
        const item = chat?.items[id];

        if (item?.kind === 'user') {
            return null;
        }

        if (item?.kind === 'assistant' && !item.parentToolUseId && item.text.trim() !== '') {
            return item;
        }

        if (item?.kind === 'note' && item.level === 'error') {
            return item;
        }
    }

    return null;
}

/* When the turn that gave the latest answer ended, since a long one began its answer well before. Null without a turn that did. */
export function answerEndedAt(chat: Pick<ChatState, 'items' | 'order'> | undefined): number | null {
    const turnId = latestAnswerOf(chat)?.turnId ?? null;
    const turn = turnId === null ? undefined : chat?.items[turnId];

    return turn?.kind === 'turn' ? turn.endedAt : null;
}

interface Standing {
    status: string | undefined;
    answer: { id: string; createdAt: number } | null;
    endedAt: number | null;
    dismissed: string | null;
    now: number;
}

/* An answer stays while the chat goes on with it, and for a while after, unless a person put it away. */
export function showsAnswer({ status, answer, endedAt, dismissed, now }: Standing): boolean {
    if (status === 'running') {
        return true;
    }

    return answer !== null && answer.id !== dismissed && (status === 'needs-you' || now - (endedAt ?? answer.createdAt) < FRESH_MS);
}
