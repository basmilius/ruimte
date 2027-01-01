import { currentEndpointId } from '@/state/current-endpoint';
import { useEndpoints } from '@/state/endpoints';
import { endpointOfNodeId } from '@/state/node-endpoint';
import { useProject } from '@/state/project';
import { sidebarMachineSnapshot } from './sidebar-projects';

/* An AI Chat that belongs to no project, which is a chat view in the Chats project of its machine. */
export interface LooseChat {
    id: string;
    name: string;
    endpointId: string;
    machine: string;
    projectId: string;
    project: string;
}

/* The loose chats of every connected machine; those of a Chats project this window shows are in its document already. */
export function looseChats(): LooseChat[] {
    const { current, currentEndpointId: shownOn } = useProject.getState();

    return useEndpoints.getState().endpoints.flatMap((endpoint) =>
        (sidebarMachineSnapshot(endpoint.id)?.projects ?? [])
            .filter(({ summary }) => summary.scratch === true && !(endpoint.id === shownOn && summary.projectId === current?.projectId))
            .flatMap(({ summary, views }) =>
                (views ?? []).flatMap(({ kind, self }) =>
                    kind === 'chat' && self !== null
                        ? [
                              {
                                  id: self.id,
                                  name: self.title,
                                  endpointId: endpoint.id,
                                  machine: endpoint.label,
                                  projectId: summary.projectId,
                                  project: summary.name
                              }
                          ]
                        : []
                )
            )
    );
}

export function looseChat(chatId: string): LooseChat | null {
    return looseChats().find((chat) => chat.id === chatId) ?? null;
}

/* The machine a chat runs on: that of the node or view that draws it here, else that of the loose chat. */
export function endpointOfChatId(chatId: string): string {
    const endpointId = endpointOfNodeId(chatId);

    return endpointId === currentEndpointId() ? (looseChat(chatId)?.endpointId ?? endpointId) : endpointId;
}
