import type { ProjectSummary } from '@ruimte/contracts';
import { queueEntries, type QueueEntry, type QueueGroup, type QueueProject } from '@/overview/queue-entries';
import type { AgentStores } from '@/sidebar/agent-node';
import { agentsIn, type ProjectAgent } from '@/surface/sidebar-rows';

export interface HomeProject extends QueueProject {
    summary: ProjectSummary;
    machineLabel: string;
}

export interface HomeRow {
    key: string;
    project: HomeProject;
    /* The agent the row is about: itself, or the one at the top when a sub-agent of it waits. */
    agent: ProjectAgent;
    entry: QueueEntry;
    /* The sub-agent that asks, by the name of its task; null where the agent asks itself. */
    asks: string | null;
}

export type HomeGroup = 'waiting' | 'working' | 'stopped' | 'finished';
export type HomeGroups = Record<HomeGroup, HomeRow[]>;

const GROUP_OF: Record<QueueGroup, HomeGroup> = {
    waiting: 'waiting',
    failed: 'stopped',
    silent: 'stopped',
    paused: 'stopped',
    working: 'working',
    finished: 'finished'
};

/* The agent that no other agent in its project opened, followed up from `agent`. */
function rootOf(agent: ProjectAgent, agents: ReadonlyMap<string, ProjectAgent>): ProjectAgent {
    const passed = new Set<string>();
    let root = agent;

    while (!passed.has(root.node.id)) {
        passed.add(root.node.id);
        const parent = root.node.task ? agents.get(root.node.task.parentId) : undefined;

        if (parent === undefined) {
            return root;
        }

        root = parent;
    }

    return root;
}

/*
 * The attention queue of every open project as Home lists it. Each thing that waits keeps a card of its own, so
 * the count is the one of attention, and a sub-agent's stands at the agent it works for. Everywhere else a
 * sub-agent has no row. What finished last stands first, over all projects. `hidden` are chats that are answered on Home itself.
 */
export function homeGroups(projects: readonly HomeProject[], stores: Pick<AgentStores, 'sessions' | 'chats'>, hidden: ReadonlySet<string>): HomeGroups {
    const groups: HomeGroups = { waiting: [], working: [], stopped: [], finished: [] };
    const known = new Map(
        projects.map((project) => [project.key, { project, agents: new Map(agentsIn(project.project).map((agent) => [agent.node.id, agent])) }])
    );

    for (const entry of queueEntries(projects, { ...stores, parentsWork: true })) {
        const place = known.get(entry.projectKey);
        const agent = place?.agents.get(entry.node.id);

        if (place === undefined || agent === undefined || hidden.has(entry.node.id)) {
            continue;
        }

        const group = GROUP_OF[entry.group];
        const root = rootOf(agent, place.agents);

        if (root !== agent && group !== 'waiting') {
            continue;
        }

        // An agent no list holds asks through its parent, which then waits itself.
        const unlisted = agent.node.status === 'needs-you' ? undefined : agent.node.childWait?.task;
        const asking = root === agent ? unlisted : (unlisted ?? agent.node.task);

        groups[group].push({ key: entry.key, project: place.project, agent: root, entry, asks: group === 'waiting' ? (asking?.title ?? null) : null });
    }

    groups.finished.sort((before, next) => (next.agent.node.activity ?? 0) - (before.agent.node.activity ?? 0));

    return groups;
}
