import { useChatRow } from '@adecore/agents-react/state';
import { useEffect } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { answerView, lastExchange, type AnswerView, type Exchange } from './answer';
import { followAnswer, useAnswerStanding } from './answer-standing';

export interface Answer {
    exchange: Exchange | null;
    running: boolean;
    view: AnswerView;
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
