import { openSidebarTarget } from '@/project/sidebar-navigation';
import { revealNode } from '@/project/views';
import { goHome } from '@/project/windows';
import { useDocument, viewOfNode } from '@/state/document';
import { useHome } from '@/state/home';
import { splitKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { nodesOfView, projectNodes } from '@/state/view-nodes';
import { bringPromptToFront } from '@/surface/canvas/prompt-stack';
import type { AnnouncedNode } from './announced-nodes';

/* Home as the chat stands on it. Only a person who kept Home on several machines may have another one there now. */
export function openHomeOf(endpointId: string): void {
    const { chats, pickMachine } = useHome.getState();

    if (Object.keys(chats).some((other) => other !== endpointId)) {
        pickMachine(endpointId);
    }

    void goHome();
}

/* Goes to a node in whichever view and project it lives. Where that is gets read now, since the window may show another project by the time it is called. */
export function openerOf(node: AnnouncedNode): () => void {
    const { id, project } = node;

    if (node.ofHome) {
        return () => openHomeOf(splitKey(node.key).endpointId);
    }

    const viewId = node.viewId ?? viewOfNode(useDocument.getState().views, nodesOfView, id)?.id;

    return () => {
        const { current, currentEndpointId: endpointId } = useProject.getState();

        if (project === null || viewId === undefined || (endpointId === project.endpointId && current?.projectId === project.projectId)) {
            revealNode(id);
            bringPromptToFront(id);

            return;
        }

        void openSidebarTarget({ ...project, viewId, nodeId: id }).then(() => {
            if (projectNodes().some((shown) => shown.id === id)) {
                bringPromptToFront(id);
            }
        });
    };
}
