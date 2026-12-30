import { useSubagentView, type SubagentTrail } from '@adecore/agents-react/chat';
import { isDrawnChatView } from '@ruimte/contracts';
import i18next from 'i18next';
import { ignoreRefusal, perform } from '@/action-port/perform';
import { revealNode, showView } from '@/project/views';
import { openInNewWindow } from '@/project/windows';
import { useDocument, viewOfNode } from '@/state/document';
import { showDrawnChat } from '@/state/drawn-chat-shows';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { showRoutineRun } from '@/state/routines-stage';
import { useToasts } from '@/state/toasts';
import { useUi } from '@/state/ui';
import { nodesOfView } from '@/state/view-nodes';
import { auxWindowId } from '@/state/window-target';
import { sidebarNavigator, type SidebarTarget } from '@/surface/sidebar-target';
import { sidebarProjectKey, useSidebarProjects } from './sidebar-projects';

async function openProject(endpointId: string, projectId: string): Promise<'done' | 'failed'> {
    return (await perform('project.switch', { endpointId, projectId }).catch(ignoreRefusal)) === null ? 'failed' : 'done';
}

function currentProject(): { endpointId: string | null; projectId: string | null } {
    return { endpointId: useProject.getState().currentEndpointId, projectId: useProject.getState().current?.projectId ?? null };
}

/* Where a project shows after a person asked for it: another window that has it comes to the front instead. */
export async function placeProject(endpointId: string, projectId: string): Promise<'here' | 'elsewhere' | 'failed'> {
    if ((await openProject(endpointId, projectId)) !== 'done') {
        return 'failed';
    }
    const current = currentProject();
    return current.endpointId === endpointId && current.projectId === projectId ? 'here' : 'elsewhere';
}

/* True once this window shows the project, which it may not when the project went to another window. */
export async function showSidebarProject(endpointId: string, projectId: string): Promise<boolean> {
    return (await placeProject(endpointId, projectId)) === 'here';
}

/* Puts the conversation at the end of a trail of sub-agents in front in its chat, or with an empty one the chat's own. */
export function showInChat(endpointId: string, chatId: string, trail: SubagentTrail): void {
    useSubagentView.getState().show(endpointKey(endpointId, chatId), trail);
}

/* Shows a target of the project on screen. */
export function revealSidebarTarget(target: SidebarTarget): void {
    if (target.run) {
        showRoutineRun(target.run);
        return;
    }

    const view = useDocument.getState().views.find((view) => view.id === target.viewId);
    // A later chat of a design is found where its design is.
    const found = view && (!target.nodeId || viewOfNode([view], nodesOfView, target.nodeId) !== null);
    if (!found) {
        useToasts.getState().show({ kind: 'error', title: i18next.t('shell:sidebar.targetGone') });
        return;
    }
    if (isDrawnChatView(view) && showDrawnChat(view.drawnBy, view.id)) {
        return;
    }
    showView(target.viewId);
    if (target.subagent) {
        showInChat(target.endpointId, target.viewId, [target.subagent]);
    }
    if (target.nodeId) {
        useSidebarProjects.getState().collapse(sidebarProjectKey(target.endpointId, target.projectId), false);
        const expanded = useUi.getState().sidebarExpanded ?? [];
        useUi.getState().setSidebarExpanded([...new Set([...expanded, target.viewId])]);
        if (view.kind === 'canvas' || view.kind === 'design') {
            revealNode(target.nodeId);
        }
    }
}

export const openSidebarTarget = sidebarNavigator({
    // An auxiliary window never leaves its project, so what is in another one goes to the window that has that.
    open: async (endpointId, projectId) => (auxWindowId() === null ? openProject(endpointId, projectId) : 'done'),
    current: currentProject,
    reveal: revealSidebarTarget,
    handOver({ endpointId, projectId, viewId, run }) {
        // The shell hands on a view and no more: a node comes up as its canvas, and a run, which stands in no view, as its project.
        openInNewWindow(endpointId, projectId, { viewId: run === undefined ? viewId : undefined });
    }
});
