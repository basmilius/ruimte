import {
    designNodeChats,
    isDesignView,
    isDrawnChatView,
    isExtensionView,
    isUnlistedView,
    projectSidebarRowHead,
    projectSidebarSelf,
    viewChats,
    type AgentKind
} from '@ruimte/contracts';
import { useShallow } from 'zustand/react/shallow';
import { useChatDrawers } from '@/extensions/drawn-chats';
import { useProjectSource } from '@/project/project-source';
import { useSidebarProjects } from '@/project/sidebar-projects';
import { useRoutineLists } from '@/routines/routine-list';
import { nodeWork } from '@/state/agent-work';
import { useEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { useEndpoints } from '@/state/endpoints';
import { endpointOfNodeIn } from '@/state/keys';
import { nodeStop } from '@/state/node-stop';
import { useProject } from '@/state/project';
import { useRoutineFailures } from '@/state/routine-failures';
import { nodeProvider, nodeStatus, type StatusOf } from '@/state/sessions';
import { useSettings } from '@/state/settings';
import { isSessionKind, withChats, type SidebarNode, type SidebarProject } from '@/surface/sidebar-rows';
import { agentNode, type AgentStores } from './agent-node';
import { routineRuns } from './routine-runs';
import { subagentsUnder } from './subagents';

/* The project on screen as the list draws it, read live from the document and the stores. */
export function useActiveProject(stores: AgentStores): SidebarProject {
    const source = useProjectSource();
    const draws = useChatDrawers();
    const listsSubagents = useSettings((state) => state.sidebarSubagents);
    const foldedChats = useSidebarProjects((state) => state.foldedChats);
    const shared = useDocument(useShallow((state) => state.shared));
    const flags = useDocument((state) => state.flags);
    const endpointId = useEndpointId();
    const endpoints = useEndpoints((state) => state.endpoints);
    const projectId = useProject((state) => state.current?.projectId ?? null);
    const routines = useRoutineLists((state) => state.lists[endpointId]);
    const failuresSeen = useRoutineFailures((state) => state.seen[endpointId]);
    const { sessions, chats, tasks } = stores;

    const asRow = (node: StatusOf & { title: string; titleSource?: SidebarNode['titleSource']; provider?: AgentKind }, chatOf?: string): SidebarNode => {
        // A node that runs on another machine is that machine's to report on.
        const machine = endpointOfNodeIn(endpoints, node, endpointId);
        const state = {
            status: nodeStatus(node, sessions, chats, endpointId) ?? null,
            stop: nodeStop(node, chats, endpointId),
            work: nodeWork(node, sessions, chats, endpointId, tasks[machine])
        };

        return {
            ...agentNode({ ...node, provider: nodeProvider(node, chats, endpointId) ?? null }, state, stores, endpointId, machine),
            ...(chatOf === undefined ? {} : { chatOf })
        };
    };

    const nodeRow = (node: ReturnType<typeof source.nodesOf>[number]): SidebarNode => {
        const own = asRow(node);
        const later = node.kind === 'design' ? designNodeChats(node) : [];

        if (later.length === 0) {
            return own;
        }

        return withChats(own, [
            asRow({ id: node.id, kind: 'chat', title: node.title, provider: node.provider, machine: node.machine }, node.id),
            // Under "Needs you", among the other nodes of its canvas, a later chat says which design it belongs to.
            ...later.map((chat) =>
                asRow({ id: chat.id, kind: 'chat', title: `${node.title} · ${chat.name}`, provider: chat.node.provider, machine: node.machine }, node.id)
            )
        ]);
    };

    return {
        activeViewId: source.activeViewId,
        openViewIds: source.openViewIds,
        runs: routines?.status === 'ready' && projectId !== null ? routineRuns(routines.result.routines, projectId, endpointId, failuresSeen, stores) : [],
        views: source.views.map((view) => {
            const designChats = isDesignView(view) ? viewChats(view) : [];
            const self = projectSidebarSelf(view);
            const own = self === null ? null : asRow({ ...self, provider: self.provider ?? undefined });

            return {
                ...projectSidebarRowHead(view, shared, flags),
                kind: view.kind,
                nodes: source
                    .nodesOf(view)
                    .filter((node) => isSessionKind(node.kind))
                    .map(nodeRow),
                // Only a session view is a node of its own; a divider and a drawing have no status.
                self:
                    own && designChats.length > 1
                        ? withChats(
                              own,
                              designChats.map((chat) => asRow({ id: chat.id, kind: 'chat', title: chat.name, provider: chat.node.provider }, view.id))
                          )
                        : own,
                hidden: isUnlistedView(view, draws),
                ...(isDrawnChatView(view) && draws(view.drawnBy) ? { drawnBy: view.drawnBy } : {}),
                ...(isExtensionView(view) ? { extension: true } : {}),
                ...(listsSubagents ? subagentsUnder(view, { chats, sessions, tasks: tasks[endpointId], endpointId, foldedChats }) : {})
            };
        })
    };
}
