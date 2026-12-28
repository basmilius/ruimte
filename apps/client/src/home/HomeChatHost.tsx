import { ChatHostProvider, type ChatHostLayer } from '@adecore/agents-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { WORKSPACE_CHAT_HOST } from '@/chat/workspace-host';
import { useEndpoints } from '@/state/endpoints';
import { ConnectionProvider } from '@/workspace/ConnectionProvider';
import { machineIn } from '@/workspace/connections';
import { openHomeLink, openHomeUrl } from './card-port';
import { HomeBoxMachine } from './HomeBoxMachine';

/* A link in the Home chat leads out of Home, where the workspace's own refuses whatever is not in the open project. */
const CONVERSATION_HOST: ChatHostLayer = {
    intelligentUi: {
        openLink: (endpointId, link) => void openHomeLink(endpointId, link),
        openUrl: (_endpointId, url) => openHomeUrl(url)
    },
    ComposerHeaderSlot: null
};

function useBoxPlaceholder(): string {
    return useTranslation('home').t('box.placeholder');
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
