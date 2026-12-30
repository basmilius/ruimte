import { ActionRefusal, type ActionCall, type ActionHandlers } from '@ruimte/actions';
import { AgentStatusSchema, isCanvasView, isChatHostView, isDesignView, nodeChats, viewChats, type AgentStatus, type ReadRequestMap } from '@ruimte/contracts';
import type { StoreApi } from 'zustand';
import { agentActivity } from '@/actions/agent-activity';
import { looseChats } from '@/project/loose-chats';
import { chatWorking, sessionWorking } from '@/state/agent-work';
import { focusedCanvas } from '@/state/canvas';
import { currentEndpointId } from '@/state/current-endpoint';
import { activeDesignChat, placeOfView, shownChatOfNode, useDesignChat } from '@/state/design-chat';
import { activeViewOf, type DocumentState } from '@/state/document';
import { endpointOfNode } from '@/state/keys';
import { useProject } from '@/state/project';
import { agentFromMachine } from '@/state/sessions';
import { nodesOfView } from '@/state/view-nodes';
import { transportFor } from '@/transport';
import { knownWord } from '@/transport-api/known-word';
import { orNull } from '@/transport-api/transport';
import { chatClientFor } from '@/workspace/connections';

interface ProjectAgent {
    id: string;
    name: string;
    kind: 'chat' | 'terminal';
    viewId: string;
    view: string;
    selected: boolean;
    /* Only on a chat outside any project: the Chats project that holds it. */
    projectId?: string;
}

/* An agent with the machine it runs on: a node's own, a loose chat's, else the workspace's. */
interface PlacedAgent {
    agent: ProjectAgent;
    endpointId: string;
}

function placedAgents(document: StoreApi<DocumentState>): PlacedAgent[] {
    const state = document.getState();
    const active = activeViewOf(state);
    const canvas = active && isCanvasView(active) ? focusedCanvas().getState() : null;
    const workspace = currentEndpointId();
    return state.views.flatMap((view): PlacedAgent[] => {
        if (isDesignView(view)) {
            const shown = activeDesignChat(placeOfView(view), useDesignChat.getState().picked);
            return viewChats(view).map((chat) => ({
                agent: {
                    id: chat.id,
                    name: chat.name,
                    kind: 'chat',
                    viewId: view.id,
                    view: view.name,
                    selected: active?.id === view.id && chat.id === shown
                },
                endpointId: workspace
            }));
        }
        if (isChatHostView(view) || view.kind === 'terminal') {
            return [
                {
                    agent: {
                        id: view.id,
                        name: view.name,
                        kind: view.kind === 'terminal' ? 'terminal' : 'chat',
                        viewId: view.id,
                        view: view.name,
                        selected: active?.id === view.id
                    },
                    endpointId: workspace
                }
            ];
        }
        if (!isCanvasView(view)) {
            return [];
        }
        return nodesOfView(view).flatMap((node): PlacedAgent[] => {
            const selected = view.id === active?.id && canvas?.selection.includes(node.id) === true;
            const endpointId = endpointOfNode(node, workspace);
            if (node.kind === 'terminal') {
                return [{ agent: { id: node.id, name: node.title, kind: 'terminal', viewId: view.id, view: view.name, selected }, endpointId }];
            }
            // A design node's chats are each an agent; the one it shows is the selected one.
            const shown = shownChatOfNode(node);
            return nodeChats(node).map((chat) => ({
                agent: {
                    id: chat.id,
                    name: chat.name,
                    kind: 'chat',
                    viewId: view.id,
                    view: view.name,
                    selected: selected && chat.id === shown
                },
                endpointId
            }));
        });
    });
}

/* The agents an actor may read: those of the project and, for Voice alone, the chats outside any project. */
function agentsFor(document: StoreApi<DocumentState>, { actor }: ActionCall<void>): PlacedAgent[] {
    const placed = placedAgents(document);

    if (actor.kind !== 'voice') {
        return placed;
    }

    return [
        ...placed,
        ...looseChats().map(({ id, name, endpointId, projectId, project }): PlacedAgent => ({
            agent: { id, name, kind: 'chat', viewId: id, view: project, selected: false, projectId },
            endpointId
        }))
    ];
}

export function projectAgents(document: StoreApi<DocumentState>): ProjectAgent[] {
    return placedAgents(document).map((placed) => placed.agent);
}

type Snapshot = [ReadRequestMap['chat.list']['result'], ReadRequestMap['session.list']['result']];

/*
 * The chats and sessions of every machine the agents run on, each asked of its own machine; null for one that is not connected
 * or did not answer, so one machine never takes down what the others tell.
 */
async function snapshotsOf(endpointIds: readonly string[], transport: typeof transportFor): Promise<Map<string, Snapshot | null>> {
    const entries = await Promise.all(
        [...new Set(endpointIds)].map(async (endpointId): Promise<[string, Snapshot | null]> => {
            const link = transport(endpointId);
            if (link?.status !== 'open') {
                return [endpointId, null];
            }
            const snapshot = await orNull('chat.list', Promise.all([link.request('chat.list', { omitCommands: true }), link.request('session.list', {})]));
            return [endpointId, snapshot];
        })
    );
    return new Map(entries);
}

interface InspectionDependencies {
    transport: typeof transportFor;
}

export function inspectionActions(document: StoreApi<DocumentState>, dependencies: Partial<InspectionDependencies> = {}): ActionHandlers<void> {
    return {
        'agents.inspect': async (_input, call) => {
            const placed = agentsFor(document, call);
            const project = useProject.getState().current?.name ?? 'Untitled project';
            const workspace = currentEndpointId();
            const snapshots = await snapshotsOf([workspace, ...placed.map((entry) => entry.endpointId)], dependencies.transport ?? transportFor);
            const connected = snapshots.get(workspace) != null;
            const agents = placed.flatMap(({ agent: target, endpointId }) => {
                const snapshot = snapshots.get(endpointId) ?? null;
                const chat = snapshot?.[0].chats.find((row) => row.chatId === target.id);
                const session = snapshot?.[1].sessions.find((row) => row.sessionId === target.id);
                if (target.kind === 'terminal' && snapshot && !session?.agent) {
                    return [];
                }
                // Loose chats pile up, and one its machine reports nothing of is at rest.
                if (target.projectId !== undefined && snapshot && !chat) {
                    return [];
                }
                const reported = !snapshot
                    ? null
                    : target.kind === 'chat'
                      ? chat?.status
                      : session?.agent?.live
                        ? session.agent.status
                        : session?.agent?.status;
                // A status of a newer machine is unknown here; a session's own is only told while its agent is live.
                const known = knownWord(AgentStatusSchema.options, reported);
                const status: AgentStatus | 'unknown' =
                    known === null || (target.kind === 'terminal' && !session?.agent?.live && known !== 'exited') ? 'unknown' : known;
                return [
                    {
                        ...target,
                        status,
                        working:
                            status === 'unknown'
                                ? null
                                : target.kind === 'chat'
                                  ? chatWorking(chat ? { info: chat } : undefined)
                                  : sessionWorking(session ? { attached: false, agent: agentFromMachine(session.agent ?? null) } : undefined),
                        toolHistory: target.kind === 'chat',
                        updatedAt: target.kind === 'terminal' ? (session?.agent?.updatedAt ?? null) : null
                    }
                ];
            });
            return { output: { project, connected, observedAt: Date.now(), agents } };
        },
        'agent.activity': async ({ agentId, limit, toolId }, call) => {
            const placed = agentsFor(document, call).find((candidate) => candidate.agent.id === agentId);
            if (!placed) {
                throw new ActionRefusal('unknown-agent', 'The agent does not belong to this project.');
            }
            const target = placed.agent;
            if (target.kind === 'terminal') {
                return { output: { agent: target.name, supported: false, tools: [], truncated: false } };
            }
            const client = chatClientFor(placed.endpointId);
            if (client === null) {
                throw new ActionRefusal('no-machine', `“${target.name}” runs on a machine this client does not know, so nothing was asked.`);
            }
            if ((dependencies.transport ?? transportFor)(placed.endpointId)?.status !== 'open') {
                throw new ActionRefusal('offline', 'The machine is disconnected; current activity is unknown.');
            }
            const snapshot = await client.inspect(agentId);
            const activity = agentActivity(snapshot.items, limit, toolId);
            if (toolId && activity.tools.length === 0) {
                throw new ActionRefusal('tool-not-found', 'That tool call is not in the available recent history. Inspect recent activity first.');
            }
            return { output: { agent: target.name, supported: true, ...activity, truncated: activity.truncated || snapshot.history?.cursor != null } };
        }
    };
}
