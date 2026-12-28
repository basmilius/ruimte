import { failedSendOutcome, offerDraft } from '@adecore/agents-react/chat';
import { create } from 'zustand';
import { homeErrorOf } from './home-errors';
import { askHome, homePageOf } from './pages';

interface Asking {
    /* What stands in the prompt box before there is a Home chat, whose composer keeps a draft itself. */
    draft: string;
    /* The box takes the focus once it is on screen. */
    wantsFocus: boolean;
    sending: boolean;
    /* Why the last question from the box did not go through, before and after there is a Home chat. */
    failure: string | null;
}

export const useAsking = create<Asking>(() => ({ draft: '', wantsFocus: false, sending: false, failure: null }));

/* Puts a question in the prompt box, for the person to change and send. */
export function suggest(endpointId: string, text: string): void {
    const chat = homePageOf(endpointId)?.chat ?? null;

    if (chat === null) {
        useAsking.setState({ draft: text, wantsFocus: true });
    } else {
        offerDraft(chat.chatId, text);
    }
}

/* Hands what still stands in the box to the composer of the chat that took its place. */
export function handOverDraft(chatId: string): void {
    const { draft } = useAsking.getState();

    if (draft !== '') {
        useAsking.setState({ draft: '' });
        offerDraft(chatId, draft);
    }
}

/* Sends what stands in the prompt box, which makes the Home chat. A refusal leaves it there; one that went unanswered may have arrived, so it is not offered again. */
export async function askFirst(endpointId: string): Promise<void> {
    const { draft, sending } = useAsking.getState();
    const text = draft.trim();

    if (sending || text === '') {
        return;
    }

    useAsking.setState({ sending: true, failure: null });

    try {
        await askHome(endpointId, text);
        useAsking.setState({ draft: '', sending: false });
    } catch (e) {
        const kept = failedSendOutcome(e) === 'refused' ? draft : '';
        useAsking.setState({ draft: kept, sending: false, failure: homeErrorOf(e) });
    }
}
