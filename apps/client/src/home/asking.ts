import { EMPTY_DRAFT, failedSendOutcome, isEmptyDraft, offerDraft, readDraft, setDraft } from '@adecore/agents-react/chat';
import { useChats } from '@adecore/agents-react/state';
import { createContext } from 'react';
import { create } from 'zustand';
import { noteDraftChange } from '@/state/draft-sync';
import { endpointKey } from '@/state/keys';
import { homeErrorOf } from './home-errors';
import { askHome, homePageOf } from './pages';

interface Question {
    /* What stands in the prompt box before there is a chat for it, whose composer keeps a draft itself. */
    draft: string;
    /* The box takes the focus once it is on screen. */
    wantsFocus: boolean;
    sending: boolean;
    /* Why the last question from the box did not go through, before and after there is a chat for it. */
    failure: string | null;
}

/* Whether a message from the prompt box goes on in the last chat, which its composer may show for a moment after a new question too. */
export const FollowsUp = createContext(false);

const NOTHING_ASKED: Question = { draft: '', wantsFocus: false, sending: false, failure: null };

/* By machine, or a question typed for one would go to the chat of another. */
const useAsking = create<Record<string, Question>>(() => ({}));

export function useQuestion(endpointId: string): Question {
    return useAsking((all) => all[endpointId] ?? NOTHING_ASKED);
}

export function questionOf(endpointId: string): Question {
    return useAsking.getState()[endpointId] ?? NOTHING_ASKED;
}

export function setQuestion(endpointId: string, change: Partial<Question>): void {
    useAsking.setState({ [endpointId]: { ...questionOf(endpointId), ...change } });
}

/* For a test, which shares this process with others. */
export function forgetQuestions(): void {
    useAsking.setState({}, true);
}

/* Puts a question in the prompt box, under what already stands there, for the person to change and send. */
export function suggest(endpointId: string, text: string): void {
    const chatId = homePageOf(endpointId)?.next?.chatId;

    // A chat that was not read yet has no composer, and the box that stands in for it hands its text over.
    if (chatId !== undefined && useChats.getState().byKey[endpointKey(endpointId, chatId)]?.info !== undefined) {
        offerDraft(chatId, text);

        return;
    }

    const { draft } = questionOf(endpointId);
    setQuestion(endpointId, { draft: draft.trim() === '' ? text : `${draft.trimEnd()}\n\n${text}`, wantsFocus: true });
}

/* Hands what still stands in the box to the composer of the chat that took its place on the same machine. */
export function handOverDraft(endpointId: string, chatId: string): void {
    const { draft } = questionOf(endpointId);

    if (draft !== '') {
        setQuestion(endpointId, { draft: '' });
        offerDraft(chatId, draft);
    }
}

/* Takes what was typed in a chat along to the one that took its place in the box, unless something stands there already. */
export function carryDraft(from: string, to: string): void {
    const draft = readDraft(from);

    if (!isEmptyDraft(draft) && isEmptyDraft(readDraft(to))) {
        setDraft(from, EMPTY_DRAFT);
        setDraft(to, draft);
        noteDraftChange(from);
        noteDraftChange(to);
    }
}

/* Sends what stands in the prompt box, which makes a chat for it. A refusal leaves it there; one that went unanswered may have arrived, so it is not offered again. */
export async function askFirst(endpointId: string): Promise<void> {
    const { draft, sending } = questionOf(endpointId);
    const text = draft.trim();

    if (sending || text === '') {
        return;
    }

    setQuestion(endpointId, { sending: true, failure: null });

    try {
        await askHome(endpointId, text);
        setQuestion(endpointId, { draft: '', sending: false });
    } catch (e) {
        const kept = failedSendOutcome(e) === 'refused' ? draft : '';
        setQuestion(endpointId, { draft: kept, sending: false, failure: homeErrorOf(e) });
    }
}
