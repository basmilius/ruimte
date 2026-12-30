import type { AgentStores } from '@/sidebar/agent-node';
import { nodeWorking } from '@/state/agent-work';
import { attentionGroupsOf } from '@/state/attention';
import { compareWaits } from '@/state/waiting';
import { agentsIn, idsOf, waitOf, waitsForPerson, type ProjectAgent, type SidebarNode, type SidebarProject } from '@/surface/sidebar-rows';
import type { SidebarTarget } from '@/surface/sidebar-target';

/* The most urgent first, and every agent in one group only. */
export const QUEUE_GROUPS = ['waiting', 'failed', 'silent', 'paused', 'working', 'finished'] as const;
export type QueueGroup = (typeof QUEUE_GROUPS)[number];

export interface QueueEntry {
    key: string;
    /* The `key` of the project it is from. */
    projectKey: string;
    group: QueueGroup;
    node: SidebarNode;
    /* The machine of its project. */
    endpointId: string;
    /* Where it lives, which only a list over several projects has to say. */
    place: string | null;
    /* Where it opens; null for a chat no view shows, and in the project on screen its node is revealed there. */
    target: SidebarTarget | null;
}

interface LiveAgents extends Pick<AgentStores, 'sessions' | 'chats'> {
    /* Counts an agent that waits for its child agents as working, for a list where those have no row. */
    parentsWork?: boolean;
}

/* One open project as the queue reads it. */
export interface QueueProject {
    key: string;
    endpointId: string;
    projectId: string;
    place: string | null;
    project: SidebarProject;
}

function queueGroupOf(node: SidebarNode, listed: ReadonlySet<string>, endpointId: string, { sessions, chats, parentsWork }: LiveAgents): QueueGroup | null {
    // As the toolbar counts it: a chat that only waits for an agent it gave a task is not at work itself, and that agent has its own row.
    const delegates = parentsWork === true && node.work === 'delegating' && !node.childWait;
    const working = delegates || node.work === 'turn' || nodeWorking({ id: node.id, kind: node.kind }, sessions, chats, node.endpointId ?? endpointId);
    const groups = attentionGroupsOf({
        status: node.status,
        waits: waitsForPerson(node, listed),
        snoozed: Boolean(node.snoozedUntil),
        working,
        unseen: node.finished === true,
        stop: node.stop ?? null
    });

    if (groups.includes('needsYou')) {
        return 'waiting';
    }

    if (groups.includes('failed')) {
        return 'failed';
    }

    if (groups.includes('working') && typeof node.silentSince === 'number') {
        return 'silent';
    }

    return groups.includes('paused') ? 'paused' : groups.includes('working') ? 'working' : groups.includes('finished') ? 'finished' : null;
}

/* `view` is null for a run of a routine, which opens in Routines. */
export function entryOf(
    { key, endpointId, projectId, place }: Omit<QueueProject, 'project'>,
    { node, view }: Pick<ProjectAgent, 'node' | 'view'>,
    group: QueueGroup
): QueueEntry {
    const opens = view === null || !view.hidden || view.drawnBy !== undefined;
    const target = { endpointId, projectId, viewId: view?.id ?? '', nodeId: node.id, ...(node.run ? { run: node.run } : {}) };

    return { key: `${key}:${node.id}`, projectKey: key, group, node, endpointId, place, target: opens ? target : null };
}

export function queueEntries(projects: readonly QueueProject[], live: LiveAgents): QueueEntry[] {
    const entries = projects.flatMap((queued) => {
        const agents = agentsIn(queued.project);
        const listed = idsOf(agents);

        return agents.flatMap((agent): QueueEntry[] => {
            const { node, view } = agent;
            // A hidden canvas is no place of the project, so its nodes count nowhere.
            const group = view?.hidden && view.kind === 'canvas' ? null : queueGroupOf(node, listed, queued.endpointId, live);

            return group === null ? [] : [entryOf(queued, agent, group)];
        });
    });
    const waits = entries.filter((entry) => entry.group === 'waiting').sort((before, next) => compareWaits(waitOf(before.node), waitOf(next.node)));

    return QUEUE_GROUPS.flatMap((group) => (group === 'waiting' ? waits : entries.filter((entry) => entry.group === group)));
}
