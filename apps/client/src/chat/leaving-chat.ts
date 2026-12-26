import { moveChatDialog, type MoveChatRequest } from '@/project/dialogs';
import { activeViewFacts } from '@/views/active-view';

/* The chat on screen when it can leave Chats: it moves only while it is not working. */
export function leavingChatId(): string | null {
    const facts = activeViewFacts();

    return facts !== null && facts.offers.moveToProject && !facts.working ? facts.view.id : null;
}

export function askToMoveChat(mode: MoveChatRequest['mode'], projectId: string | null): void {
    const chatId = leavingChatId();

    if (chatId !== null) {
        moveChatDialog.set({ chatId, mode, projectId });
    }
}
