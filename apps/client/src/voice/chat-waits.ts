import { useChats } from '@adecore/agents-react/state';
import { chatNameOf } from '@ruimte/contracts';
import { chatWaitsPrompt, requestLines, VoiceWaitWatch, WAITING_COMMENTARY, type VoiceChatPlace, type VoiceCompletionDelivery } from '@ruimte/voice';
import { sidebarMachineSnapshot } from '@/project/sidebar-projects';
import { currentEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { splitKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { snoozeOf, useSnoozes } from '@/state/snooze';

/* A chat by the names the sidebar gives it, in any project this window knows; null for a helper no list shows and for one a person snoozed. */
function placeOf(key: string): VoiceChatPlace | null {
    const { endpointId, id } = splitKey(key);
    if (snoozeOf(useSnoozes.getState().byKey, endpointId, id) !== null) {
        return null;
    }
    const current = useProject.getState().current;
    const here = current !== null && endpointId === currentEndpointId() ? chatNameOf(useDocument.getState().views, id) : null;
    if (current !== null && here !== null) {
        return { chat: here, project: current.name };
    }
    for (const { summary, views, drawn } of sidebarMachineSnapshot(endpointId)?.projects ?? []) {
        if (summary.closedAt != null) {
            continue;
        }
        const nodes = [...(views ?? []), ...(drawn ?? [])].flatMap((row) => [...row.nodes, ...(row.self === null ? [] : [row.self])]);
        const node = nodes.find((candidate) => candidate.kind === 'chat' && (candidate.id === id || candidate.chats?.includes(id) === true));
        if (node !== undefined) {
            return { chat: node.title, project: summary.name };
        }
    }
    return null;
}

/* The chats that wait when Voice starts, as context: what waits already is no news. */
export function waitingChats(): string[] {
    return Object.entries(useChats.getState().statusByKey).flatMap(([key, { info }]) => {
        const lines = requestLines(info.requests);
        const place = lines.length === 0 ? null : placeOf(key);
        return place === null ? [] : [`${place.chat} in project ${place.project} (${lines.join('; ')})`];
    });
}

/* Tells the session of every chat that starts to wait on the person; one it set to work is told by its own follow-up. */
export function followChatWaits(delivery: Pick<VoiceCompletionDelivery, 'report'>, follows: (key: string) => boolean): () => void {
    const watch = new VoiceWaitWatch();
    let last = useChats.getState().statusByKey;
    for (const [key, { info }] of Object.entries(last)) {
        watch.observe(key, info.requests);
    }
    return useChats.subscribe(({ statusByKey }) => {
        if (statusByKey === last) {
            return;
        }
        const before = last;
        last = statusByKey;
        for (const [key, status] of Object.entries(statusByKey)) {
            const fresh = before[key] === status ? [] : watch.observe(key, status.info.requests);
            const place = fresh.length === 0 || follows(key) ? null : placeOf(key);
            if (place !== null) {
                delivery.report(`${key}:request-${fresh[0]!.requestId}`, key, chatWaitsPrompt(place, fresh), WAITING_COMMENTARY);
            }
        }
    });
}
