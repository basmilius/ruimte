import { endpointKey, endpointOfNode } from '@/state/keys';
import { useSessions } from '@/state/sessions';
import type { SidebarNode } from '@/surface/sidebar-rows';

/*
 * The node whose prompts a row shows. A row that waits through a hidden sub-agent asks nothing itself,
 * so its card shows what that sub-agent asks, on the machine the sub-agent runs on.
 */
export function useAskingNode(endpointId: string, node: SidebarNode): { endpointId: string; node: SidebarNode } {
    const wait = node.status === 'needs-you' || node.childWait?.kind !== 'needs-you' ? null : node.childWait;
    const childEndpointId = wait === null ? endpointId : endpointOfNode(wait.task, endpointId);
    const terminal = useSessions((state) => wait !== null && state.byKey[endpointKey(childEndpointId, wait.task.childId)] !== undefined);

    if (wait === null) {
        return { endpointId, node };
    }

    return {
        endpointId: childEndpointId,
        node: { id: wait.task.childId, title: node.title, kind: terminal ? 'terminal' : 'chat', provider: null, status: 'needs-you', draft: false }
    };
}
