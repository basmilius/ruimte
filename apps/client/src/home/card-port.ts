import type { ChatUiLinkReading, HomeCard } from '@ruimte/contracts';
import i18next from 'i18next';
import { openUiLink } from '@/chat/ui-links';
import { openInSystemBrowser } from '@/desktop/bridge';
import { openSidebarTarget, placeProject } from '@/project/sidebar-navigation';
import { openInNewWindow } from '@/project/windows';
import { uiLinkKey } from '@/state/handed-view';
import { homeDeviceId } from '@/state/home';
import { useToasts } from '@/state/toasts';
import { machineTransport } from '@/transport';
import { connectedTransport } from '@/workspace/reach';
import { homeErrorOf, homeRefusal } from './home-errors';
import type { UiBlockPort } from './ui-block/port';

/* Home stands outside every project, so what a link names opens in its own project first. */
export async function openHomeLink(endpointId: string, link: ChatUiLinkReading, about?: string): Promise<void> {
    const projectId = link.projectId ?? about;
    const target = link.target;

    if (target === undefined || projectId === undefined) {
        useToasts.getState().show({ kind: 'error', title: i18next.t('home:card.linkWithoutProject') });

        return;
    }

    if (target.type === 'Node') {
        const place = link.viewId === undefined ? { viewId: target.id } : { viewId: link.viewId, nodeId: target.id };
        await openSidebarTarget({ endpointId, projectId, ...place });

        return;
    }

    const place = await placeProject(endpointId, projectId);

    if (place === 'here') {
        openUiLink(endpointId, { ...link, projectId });
    } else if (place === 'elsewhere' && link.state === 'chip') {
        openInNewWindow(endpointId, projectId, { viewId: uiLinkKey(link) });
    }
}

export function openHomeUrl(input: string): void {
    const url = URL.canParse(input) ? new URL(input) : null;

    if (url?.protocol === 'http:' || url?.protocol === 'https:') {
        openInSystemBrowser(url.href);
    } else {
        useToasts.getState().show({ kind: 'error', title: i18next.t('chat:uiLink.invalidUrl') });
    }
}

/* The words beside a reading or a link that was refused, in the language of this client where it knows the code. */
function inWords<Answer extends { code?: string; reason?: string }>(answer: Answer): Answer {
    const reason = homeRefusal(answer.code);

    return reason === null ? answer : { ...answer, reason };
}

/* What the block of a card may ask: its sources, links and choices, each as the card stood when the person saw it. */
export function cardPort(endpointId: string, card: HomeCard): UiBlockPort<ChatUiLinkReading> {
    const at = () => ({ deviceId: homeDeviceId(), cardId: card.id, revision: card.revision });
    // Every card reads on a clock, so these fail at once on a machine that is away rather than bring it up each time.
    const machine = machineTransport(endpointId);

    return {
        query: async (query, values) => inWords(await machine.request('home.query', { ...at(), values, query })),
        link: async (nodeId, values, reads) => inWords(await machine.request('home.link', { ...at(), values, nodeId, reads })),
        openLink: (link) => void openHomeLink(endpointId, link, card.projectId),
        linkFailed: (reason) =>
            useToasts.getState().show({
                kind: 'error',
                title: i18next.t('agent-chat:blocks.openFailed'),
                ...(reason === undefined ? {} : { description: homeErrorOf(reason) })
            }),
        openUrl: openHomeUrl,
        choose: async (choiceId, values, reads, requestId) => {
            try {
                const { transport } = await connectedTransport(endpointId);
                const { queued } = await transport.request('home.choose', { ...at(), values, choiceId, reads, requestId });

                return queued ? 'queued' : 'sent';
            } catch (e) {
                // The card itself only says that the choice failed.
                useToasts.getState().show({ kind: 'error', title: i18next.t('home:card.choiceFailed'), description: homeErrorOf(e) });

                throw e;
            }
        }
    };
}
