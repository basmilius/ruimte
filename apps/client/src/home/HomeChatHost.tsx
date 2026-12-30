import { ChatHostProvider, type ChatHost, type ChatHostLayer } from '@adecore/agents-react';
import { useContext, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CHAT_HOST } from '@/chat/host';
import { WORKSPACE_CHAT_HOST } from '@/chat/workspace-host';
import { useCardPrompts } from '@/prompts/use-card-prompts';
import { useEndpoints } from '@/state/endpoints';
import { transportFor } from '@/transport';
import { machineAnswers } from '@/transport/features';
import { ConnectionProvider } from '@/workspace/ConnectionProvider';
import { machineIn } from '@/workspace/connections';
import { FollowsUp } from './asking';
import { useAskingChatId } from './asking-chats';
import { openHomeLink, openHomeUrl } from './card-port';
import { HomeBoxMachine } from './HomeBoxMachine';
import { whenMet } from './pages';

const NO_STATUS: ReturnType<NonNullable<ChatHost['useComposerStatus']>> = [];

/*
 * Asks once the machine knows this connection, since it refuses what stands in the Home chat to any other. One without
 * Home never does, and says itself why it refuses a block in the run of a routine.
 */
function onceMet<Payload, Answer>(
    ask: ((endpointId: string, payload: Payload) => Promise<Answer>) | undefined
): ((endpointId: string, payload: Payload) => Promise<Answer>) | undefined {
    return (
        ask &&
        (async (endpointId, payload) => {
            const connection = transportFor(endpointId)?.connection;

            if (connection?.status !== 'open' || machineAnswers(connection, 'home.watch')) {
                await whenMet(endpointId);
            }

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

/* What a chat outside a project window does in its own way, without the machine it is on. */
export function HomeChatLayers({ children }: { children: ReactNode }) {
    return (
        <ChatHostProvider host={WORKSPACE_CHAT_HOST}>
            <ChatHostProvider host={CONVERSATION_HOST}>{children}</ChatHostProvider>
        </ChatHostProvider>
    );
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

    return <HomeChatLayers>{box ? <ChatHostProvider host={BOX_HOST}>{chat}</ChatHostProvider> : chat}</HomeChatLayers>;
}
