import { useChatRow, useChats, type ChatState } from '@adecore/agents-react/state';
import { useEffect } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { endpointKey } from '@/state/keys';
import { fireAndForget } from '@/transport-api/transport';
import { chatClientFor } from '@/workspace/connections';
import { answerView, lastExchange, type AnswerView, type Exchange } from './answer';
import { followAnswer, useAnswerStanding } from './answer-standing';

export interface Answer {
    exchange: Exchange | null;
    running: boolean;
    view: AnswerView;
}

/* The page before the ones that are loaded, while the last question is in none of them. */
function cursorToQuestion(row: ChatState | undefined): string | null {
    return lastExchange(row) === null ? (row?.history?.cursor ?? null) : null;
}

async function loadQuestion(endpointId: string, chatId: string): Promise<void> {
    const cursorNow = (): string | null => cursorToQuestion(useChats.getState().byKey[endpointKey(endpointId, chatId)]);
    let asked: string | null = null;

    // A page that did not come leaves the cursor where it was.
    for (let cursor = cursorNow(); cursor !== null && cursor !== asked; cursor = cursorNow()) {
        asked = cursor;
        await chatClientFor(endpointId)?.loadEarlier(chatId, cursor);
    }
}

/* A long answer fills the page a chat opens with, and its question is in one before it. */
export function useWholeAnswer(endpointId: string, chatId: string | null): void {
    const missing = useChatRow(chatId ?? '', (row) => cursorToQuestion(row) !== null);

    useEffect(() => {
        if (chatId !== null && missing) {
            void fireAndForget('chat.history', loadQuestion(endpointId, chatId));
        }
    }, [endpointId, chatId, missing]);
}

/* How the last question of Home stands, and that it was seen running, so its end opens the answer. */
export function useAnswer(chatId: string | null): Answer {
    const exchange = useChatRow(chatId ?? '', useShallow(lastExchange));
    const running = useChatRow(chatId ?? '', (row) => row?.info?.status) === 'running';
    const id = exchange?.id ?? null;
    const standing = useAnswerStanding(id);

    useEffect(() => {
        if (running && id !== null) {
            followAnswer(id);
        }
    }, [running, id]);

    return { exchange, running, view: answerView({ exchange, running, ...standing }) };
}
