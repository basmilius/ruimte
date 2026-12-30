import type { ChatUiLinkReading } from '@ruimte/contracts';
import i18next from 'i18next';
import { createElement } from 'react';
import { perform } from '@/action-port/perform';
import { useToasts } from '@/state/toasts';
import { connectedTransport } from '@/workspace/reach';
import { openHomeLink, openHomeUrl } from './card-port';
import { homeErrorOf } from './home-errors';
import { whenMet } from './pages';
import { ProjectMark } from './ProjectMark';
import type { UiBlockPort } from './ui-block/port';

interface AnswerBlock {
    chatId: string;
    itemId: string;
    blockId: string;
    revision: string;
}

/* What a block in an answer may ask. The machine answers it only once it knows which device this is. */
export function answerPort(endpointId: string, at: AnswerBlock): UiBlockPort<ChatUiLinkReading> {
    const machine = async () => {
        await whenMet(endpointId);

        return (await connectedTransport(endpointId)).transport;
    };

    return {
        query: async (query, values) => (await machine()).request('ui.query', { ...at, query, values }),
        link: async (nodeId, values, reads) => (await machine()).request('ui.link', { ...at, nodeId, values, reads }),
        openLink: (link) => void openHomeLink(endpointId, link),
        linkFailed: (reason) =>
            useToasts.getState().show({
                kind: 'error',
                title: i18next.t('agent-chat:blocks.openFailed'),
                ...(reason === undefined ? {} : { description: homeErrorOf(reason) })
            }),
        openUrl: openHomeUrl,
        projectMark: (projectId) => createElement(ProjectMark, { endpointId, projectId }),
        choose: async (choiceId, values, reads) => {
            await whenMet(endpointId);

            return (await perform('chat.uiChoice', { ...at, choiceId, values, reads })).queued ? 'queued' : 'sent';
        }
    };
}
