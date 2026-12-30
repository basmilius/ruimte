import { useChats, type ChatStatuses } from '@adecore/agents-react/state';
import type { ComputerApproval } from '@ruimte/contracts';
import { useComputer } from '@/computer/computer';
import { endpointKey } from '@/state/keys';

export interface AskingChat {
    chatId: string;
    /* What the sub-agent works on, by the name its parent gave it; null for the chat of Home itself. */
    subagent: string | null;
}

/*
 * The first chat that waits on a person: the one of Home, or an agent under it, which no list shows. An app an
 * agent asks for leaves its chat `running`, so those cards count beside the status. One that `isPassed` is passed over.
 */
export function askingChatOf(
    endpointId: string,
    homeChatId: string,
    chats: ChatStatuses,
    approvals: readonly Pick<ComputerApproval, 'nodeId'>[] | undefined,
    isPassed: (chatId: string) => boolean = () => false
): AskingChat | null {
    const found: AskingChat[] = [{ chatId: homeChatId, subagent: null }];
    const seen = new Set([homeChatId]);

    for (const chat of found) {
        const info = chats[endpointKey(endpointId, chat.chatId)]?.info;

        const asks = info?.status === 'needs-you' || approvals?.some((approval) => approval.nodeId === chat.chatId);

        if (asks && !isPassed(chat.chatId)) {
            return chat;
        }

        for (const { childId, title } of info?.subagents ?? []) {
            if (childId !== undefined && !seen.has(childId)) {
                seen.add(childId);
                found.push({ chatId: childId, subagent: title });
            }
        }
    }

    return null;
}

/* The same as an id, which stays equal while other chats move. */
export function useAskingChatId(endpointId: string, homeChatId: string | null): string | null {
    const approvals = useComputer((state) => state.approvals[endpointId]);

    return useChats((state) => (homeChatId === null ? null : (askingChatOf(endpointId, homeChatId, state.statusByKey, approvals)?.chatId ?? null)));
}
