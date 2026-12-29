import { ChatHostProvider, type ChatHost, type ChatHostLayer } from '@adecore/agents-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CHAT_HOST } from '@/chat/host';
import { useRuimtePrompts, WORKSPACE_CHAT_HOST } from '@/chat/workspace-host';
import { useEndpoints } from '@/state/endpoints';
import { ConnectionProvider } from '@/workspace/ConnectionProvider';
import { machineIn } from '@/workspace/connections';
import { useAskingChatId } from './asking-chats';
import { openHomeLink, openHomeUrl } from './card-port';
import { HomeBoxMachine } from './HomeBoxMachine';
import { useKeptHome, whenMet } from './pages';

const NO_STATUS: ReturnType<NonNullable<ChatHost['useComposerStatus']>> = [];

/* Asks once the machine knows this connection, since it refuses what stands in the Home chat to any other. */
function onceMet<Payload, Answer>(
    ask: ((endpointId: string, payload: Payload) => Promise<Answer>) | undefined
): ((endpointId: string, payload: Payload) => Promise<Answer>) | undefined {
    return (
        ask &&
        (async (endpointId, payload) => {
            await whenMet(endpointId);

            return await ask(endpointId, payload);
        })
    );
}

/*
 * A link in the Home chat leads out of Home, where the workspace's own refuses whatever is not in the open project.
 * What opens a dialog or a panel of a workspace is left out: here it would show nothing, and stand over the next
 * project that opens.
 */
const CONVERSATION_HOST: ChatHostLayer = {
    intelligentUi: {
        query: onceMet(CHAT_HOST.intelligentUi?.query),
        link: onceMet(CHAT_HOST.intelligentUi?.link),
        diff: onceMet(CHAT_HOST.intelligentUi?.diff),
        sendChoice: onceMet(CHAT_HOST.intelligentUi?.sendChoice),
        openLink: (endpointId, link) => void openHomeLink(endpointId, link),
        openUrl: (_endpointId, url) => openHomeUrl(url)
    },
    prompts: { useExtra: useCardsOf },
    ComposerHeaderSlot: null,
    fork: null,
    openNewChat: null,
    fileLinks: null,
    renderShellCodeBlock: undefined,
    useCommitLink: () => null,
    useComposerStatus: () => NO_STATUS,
    attachments: { saveToProject: undefined }
};

function useBoxPlaceholder(endpointId: string, chatId: string): string {
    const { t } = useTranslation('home');

    return t(useKeptHome(endpointId)?.chat?.chatId === chatId ? 'box.followUp' : 'box.placeholder');
}

/* The cards of the chat and of an agent under it, whose requests the chat shows by itself. */
function useCardsOf(endpointId: string, chatId: string): ReturnType<ChatHost['prompts']['useExtra']> {
    const asking = useAskingChatId(endpointId, chatId) ?? chatId;
    const own = useRuimtePrompts(endpointId, chatId);
    const under = useRuimtePrompts(endpointId, asking);

    return asking === chatId ? own : [...own, ...under];
}

const BOX_HOST: ChatHostLayer = { ComposerSlot: HomeBoxMachine, useComposerPlaceholder: useBoxPlaceholder };

/* The Home chat as a workspace draws a chat. `box` puts the machine and its menu among the controls of the composer. */
export function HomeChatHost({ endpointId, box = false, children }: { endpointId: string; box?: boolean; children: ReactNode }) {
    const machine = machineIn(
        useEndpoints((state) => state.endpoints),
        endpointId
    );

    if (machine === null) {
        return null;
    }

    const chat = <ConnectionProvider connection={machine}>{children}</ConnectionProvider>;

    return (
        <ChatHostProvider host={WORKSPACE_CHAT_HOST}>
            <ChatHostProvider host={CONVERSATION_HOST}>{box ? <ChatHostProvider host={BOX_HOST}>{chat}</ChatHostProvider> : chat}</ChatHostProvider>
        </ChatHostProvider>
    );
}
