import { useChats, type ChatStatuses } from '@adecore/agents-react/state';
import { useState } from 'react';
import { useCanvas } from '@/state/canvas';
import { useEndpointId } from '@/state/current-endpoint';
import { endpointKey } from '@/state/keys';
import { useSettings } from '@/state/settings';

/*
 * Whether a chat has something to show outside its own node, which needs its thread: a card in the prompt stack, of
 * its own or of an agent it opened, or the cards of a workflow or a command that stand beside the node.
 */
function showsBesideItself(statuses: ChatStatuses, key: string): boolean {
    const info = statuses[key]?.info;

    if (info === undefined) {
        return false;
    }

    return info.status === 'needs-you' || info.delegating === true || (info.subagents ?? []).length > 0 || (info.background ?? []).length > 0;
}

/*
 * Whether the chat of a node connects to its machine: once it is seen or selected, or while it has something to show
 * from out of sight. It stays connected from then on. Without the setting every chat of the canvas connects at once.
 */
export function useChatConnects(id: string, seen: boolean): boolean {
    const key = endpointKey(useEndpointId(), id);
    const onSight = useSettings((s) => s.canvasChatsConnectOnSight);
    const selected = useCanvas((s) => s.selection.includes(id));
    const calls = useChats((s) => showsBesideItself(s.statusByKey, key));
    const wanted = seen || !onSight || selected || calls;
    const [connected, setConnected] = useState(wanted);

    if (wanted && !connected) {
        setConnected(true);
    }

    return wanted || connected;
}
