import { ChatHostProvider, type ChatHost, type ChatHostLayer } from '@adecore/agents-react';
import { useContext, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CHAT_HOST } from '@/chat/host';
import { WORKSPACE_CHAT_HOST } from '@/chat/workspace-host';
import { useCardPrompts } from '@/prompts/use-card-prompts';
import { useEndpoints } from '@/state/endpoints';
import { machineTransport } from '@/transport';
import { ConnectionProvider } from '@/workspace/ConnectionProvider';
import { machineIn } from '@/workspace/connections';
import { FollowsUp } from './asking';
import { useAskingChatId } from './asking-chats';
import { openHomeLink, openHomeUrl } from './card-port';
import { HomeBoxMachine } from './HomeBoxMachine';
import { whenMet } from './pages';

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
 * A link in a chat on Home leads out of Home, where the workspace's own refuses whatever is not in the open project.
 * What opens a dialog or a panel of a workspace is left out: here it would show nothing, and stand over the next
 * project that opens.
 */
const CONVERSATION_HOST: ChatHostLayer = {
    intelligentUi: {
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

const HOME_CHAT_HOST: ChatHostLayer = {
    intelligentUi: {
        query: onceMet(CHAT_HOST.intelligentUi?.query),
        link: onceMet(CHAT_HOST.intelligentUi?.link),
        diff: onceMet(CHAT_HOST.intelligentUi?.diff),
        sendChoice: onceMet(CHAT_HOST.intelligentUi?.sendChoice)
    }
};

/*
 * The run of a routine may be on another machine than the one that keeps Home, and the actions of a person look for a
 * chat on that one. Without them the chat asks the machine it is drawn from.
 */
const RUN_HOST: ChatHostLayer = {
    actions: null,
    intelligentUi: {
        sendChoice: async (endpointId, payload) => ((await machineTransport(endpointId).request('chat.uiChoice', payload)).queued ? 'queued' : 'sent')
    }
};

function useBoxPlaceholder(): string {
    const { t } = useTranslation('home');

    return t(useContext(FollowsUp) ? 'box.followUp' : 'box.placeholder');
}

/* The cards of the chat and of an agent under it, whose requests the chat shows by itself. */
function useCardsOf(endpointId: string, chatId: string): ReturnType<ChatHost['prompts']['useExtra']> {
    const asking = useAskingChatId(endpointId, chatId) ?? chatId;
    const own = useCardPrompts(endpointId, chatId);
    const under = useCardPrompts(endpointId, asking);

    // A chat whose tasks this window knows brings the cards of the agents under it already.
    return asking === chatId ? own : [...own, ...under.filter((prompt) => !own.some((shown) => shown.id === prompt.id))];
}

const BOX_HOST: ChatHostLayer = { ComposerSlot: HomeBoxMachine, useComposerPlaceholder: useBoxPlaceholder };

/* What a chat outside a project window does in its own way. `own` is what sets the chat of Home and a run apart. */
function ConversationLayers({ own, children }: { own: ChatHostLayer; children: ReactNode }) {
    return (
        <ChatHostProvider host={WORKSPACE_CHAT_HOST}>
            <ChatHostProvider host={CONVERSATION_HOST}>
                <ChatHostProvider host={own}>{children}</ChatHostProvider>
            </ChatHostProvider>
        </ChatHostProvider>
    );
}

/* The chat of a run on Home, on the machine of the `ConnectionProvider` around it. */
export function RunChatHost({ children }: { children: ReactNode }) {
    return <ConversationLayers own={RUN_HOST}>{children}</ConversationLayers>;
}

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

    return <ConversationLayers own={HOME_CHAT_HOST}>{box ? <ChatHostProvider host={BOX_HOST}>{chat}</ChatHostProvider> : chat}</ConversationLayers>;
}
