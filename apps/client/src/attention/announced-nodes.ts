import { useChats } from '@adecore/agents-react/state';
import { isRecentProject, type AgentStatus, type ProjectSidebarView, type WaitAsk } from '@ruimte/contracts';
import i18next from 'i18next';
import { sidebarMachineSnapshot } from '@/project/sidebar-projects';
import { currentEndpointId } from '@/state/current-endpoint';
import { useHome } from '@/state/home';
import { endpointKey, endpointOfNode } from '@/state/keys';
import { nodeStop, stopCause } from '@/state/node-stop';
import { useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { nodeStatus, nodeWaitAsk, useSessions, type StatusOf } from '@/state/sessions';
import { nodesOfRow, projectNodes } from '@/state/view-nodes';
import { useWaitingSince, waitDetailsOf } from '@/state/waiting';
import { auxWindowId } from '@/state/window-target';

export interface ProjectPlace {
    endpointId: string;
    projectId: string;
}

/* A node a notification may be about, with what this window knows of it. */
export interface AnnouncedNode {
    /* `endpointKey` of the machine the node runs on. */
    key: string;
    id: string;
    kind: StatusOf['kind'];
    title: string;
    project: ProjectPlace | null;

    /* Null for a node of the project on screen, whose document says it. */
    viewId: string | null;

    /* Whether its project is on screen in this window, or Home for a chat of Home. */
    here: boolean;

    /* A chat of Home, which stands in no project a window shows. */
    ofHome?: true;

    status: AgentStatus | undefined;

    /* What cut its last turn off, which an idle chat says beside its status. */
    stop: ReturnType<typeof stopCause>;
    ask: WaitAsk | null;

    /* Whether `status` and `ask` come from one row. If not, an `ask` that is gone may only be ahead of the status. */
    asksWithStatus: boolean;

    /* When it started to wait, on the machine's clock, so every window has the same date. */
    waitingSince: number;

    /* Tells the end of one turn from the next, by the machine's count or clock, so every window has the same number. */
    turn: number | undefined;
}

function shownNodes(): AnnouncedNode[] {
    const { current, currentEndpointId: projectEndpointId } = useProject.getState();
    const project = current === null || projectEndpointId === null ? null : { endpointId: projectEndpointId, projectId: current.projectId };
    const endpointId = currentEndpointId();
    const sessions = useSessions.getState().byKey;
    const chats = useChats.getState().statusByKey;
    const since = useWaitingSince.getState().byKey;

    return projectNodes().map((node) => {
        const machine = endpointOfNode(node, endpointId);
        const key = endpointKey(machine, node.id);
        const known = sessions[key] !== undefined || chats[key] !== undefined;
        // A project switch drops the rows of the machine until it lists them again, and a wait goes on meanwhile.
        const waits = !known && sidebarMachineSnapshot(machine)?.statuses[`${node.kind === 'terminal' ? 'terminal' : 'chat'}:${node.id}`] === 'needs-you';

        return {
            key,
            id: node.id,
            kind: node.kind,
            title: node.title,
            project,
            viewId: null,
            here: true,
            status: waits ? 'needs-you' : nodeStatus(node, sessions, chats, endpointId),
            stop: stopCause(nodeStop(node, chats, endpointId)),
            ask: nodeWaitAsk(node, sessions, chats, endpointId),
            asksWithStatus: known,
            waitingSince: waitDetailsOf(node, sessions, chats, since, endpointId).since,
            turn: node.kind === 'terminal' ? sessions[key]?.agent?.updatedAt : chats[key]?.info.usage.turns
        };
    });
}

function sidebarNodes(rows: readonly ProjectSidebarView[]): { id: string; title: string; kind: 'chat' | 'terminal'; viewId: string }[] {
    return rows.flatMap((row) =>
        nodesOfRow(row).flatMap(({ id, title, kind, chats = [] }) =>
            kind === 'chat' || kind === 'terminal' ? [id, ...chats].map((session) => ({ id: session, title, kind, viewId: row.id })) : []
        )
    );
}

function backgroundNodes(): AnnouncedNode[] {
    const sessions = useSessions.getState().byKey;
    const chats = useChats.getState().statusByKey;

    return useProjectList.getState().projects.flatMap(({ endpointId, summary }) => {
        const snapshot = isRecentProject(summary) ? null : sidebarMachineSnapshot(endpointId);
        const project = snapshot?.projects.find((row) => row.summary.projectId === summary.projectId);

        if (!snapshot || !project) {
            return [];
        }

        return sidebarNodes([...(project.views ?? []), ...(project.drawn ?? [])]).map(({ id, title, kind, viewId }): AnnouncedNode => {
            const row = `${kind}:${id}`;
            const status = snapshot.statuses[row];

            return {
                key: endpointKey(endpointId, id),
                id,
                kind,
                title,
                project: { endpointId, projectId: summary.projectId },
                viewId,
                here: false,
                // A shell at its prompt reads running too, and an agent that starts in it ended no turn.
                status: status === 'running' && snapshot.turns[row] === undefined ? undefined : status,
                stop: stopCause(snapshot.stops[row] ?? null),
                ask: nodeWaitAsk({ id, kind }, sessions, chats, endpointId),
                asksWithStatus: false,
                waitingSince: snapshot.waitingSince[row] ?? Infinity,
                turn: snapshot.turnMarks[row]
            };
        });
    });
}

/* The chats of this device's Home, which the machine tells of like any other while no list holds them. */
function homeNodes(): AnnouncedNode[] {
    const { chats: kept, shown } = useHome.getState();
    const sessions = useSessions.getState().byKey;
    const chats = useChats.getState().statusByKey;

    return Object.entries(kept).flatMap(([endpointId, ids]) => {
        const snapshot = sidebarMachineSnapshot(endpointId);

        return snapshot === null
            ? []
            : ids.map((id): AnnouncedNode => {
                  const row = `chat:${id}`;

                  return {
                      key: endpointKey(endpointId, id),
                      id,
                      kind: 'chat',
                      title: i18next.t('shell:menu.home'),
                      project: null,
                      viewId: null,
                      here: shown === endpointId,
                      ofHome: true,
                      status: snapshot.statuses[row],
                      stop: stopCause(snapshot.stops[row] ?? null),
                      ask: nodeWaitAsk({ id, kind: 'chat' }, sessions, chats, endpointId),
                      asksWithStatus: false,
                      waitingSince: snapshot.waitingSince[row] ?? Infinity,
                      turn: snapshot.turnMarks[row]
                  };
              });
    });
}

/*
 * The chats of Home, the nodes of the project on screen and of every other open one, on each machine this window has a link
 * to. An auxiliary window never leaves its project, so it speaks for no other.
 */
export function announcedNodes(): AnnouncedNode[] {
    const shown = shownNodes();

    if (auxWindowId() !== null) {
        return shown;
    }

    const nodes = new Map<string, AnnouncedNode>();

    // Each once, as the first that has it: a window that shows Chats may hold a chat of Home as well.
    for (const node of [...homeNodes(), ...shown, ...backgroundNodes()]) {
        if (!nodes.has(node.key)) {
            nodes.set(node.key, node);
        }
    }

    return [...nodes.values()];
}
