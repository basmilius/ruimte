import type { ChatQueuedMessage, ProjectSummary } from '@ruimte/contracts';
import { entryOf, queueEntries, type QueueEntry, type QueueGroup, type QueueProject } from '@/overview/queue-entries';
import type { AgentStores } from '@/sidebar/agent-node';
import { endpointKey } from '@/state/keys';
import type { TurnEnds } from '@/state/push-attention';
import { agentsIn, idsOf, waitsForPerson, type ProjectAgent } from '@/surface/sidebar-rows';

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
    /* When its last turn ended, for an agent that finished; null while its machine did not say. */
    finishedAt: number | null;
    /* A chat of Home, which no project shows and nothing opens. */
    ofHome?: true;
    /* What waits in the queue of a chat of Home that asks nothing else, until a person says it may go on. */
    held?: readonly ChatQueuedMessage[];
}

/* Read ones make room for later ones and go after a while; an unread one always stands there. */
const FINISHED_ROWS = 10;
const READ_STAYS_MS = 60 * 60_000;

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

function isAtRest({ node }: ProjectAgent, listed: ReadonlySet<string>): boolean {
    return node.status !== 'running' && node.work == null && !waitsForPerson(node, listed);
}

/*
 * The attention queue of every open project as Home lists it. Each thing that waits keeps a card of its own, so
 * the count is the one of attention, and a sub-agent's stands at the agent it works for. Everywhere else a
 * sub-agent has no row. What finished last stands first, over all projects, and stays for an hour after a person read
 * it. `hidden` are chats that are answered on Home itself.
 */
export function homeGroups(
    projects: readonly HomeProject[],
    stores: Pick<AgentStores, 'sessions' | 'chats'> & { turnEnds: TurnEnds },
    hidden: ReadonlySet<string>,
    now: number
): HomeGroups {
    const groups: HomeGroups = { waiting: [], working: [], stopped: [], finished: [] };
    const known = new Map(
        projects.map((project) => [project.key, { project, agents: new Map(agentsIn(project.project).map((agent) => [agent.node.id, agent])) }])
    );

    const queued = queueEntries(projects, { ...stores, parentsWork: true });
    const placed = new Set(queued.map(({ key }) => key));
    const endOf = ({ node }: ProjectAgent, project: HomeProject) => stores.turnEnds[endpointKey(node.endpointId ?? project.endpointId, node.id)];

    for (const entry of queued) {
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

        groups[group].push({
            key: entry.key,
            project: place.project,
            agent: root,
            entry,
            asks: group === 'waiting' ? (asking?.title ?? null) : null,
            finishedAt: group === 'finished' ? (endOf(root, place.project)?.at ?? null) : null
        });
    }

    // What a person read is in no queue, so these come from the projects themselves.
    for (const { project, agents } of known.values()) {
        const listed = idsOf([...agents.values()]);

        for (const agent of agents.values()) {
            const entry = entryOf(project, agent, 'finished');
            const end = endOf(agent, project);

            if (
                end !== undefined &&
                // A turn a person watched end is read before it ended.
                Math.max(end.at, end.readAt ?? 0) > now - READ_STAYS_MS &&
                entry.target !== null &&
                !placed.has(entry.key) &&
                !hidden.has(agent.node.id) &&
                !(agent.view?.hidden && agent.view.kind === 'canvas') &&
                rootOf(agent, agents) === agent &&
                isAtRest(agent, listed)
            ) {
                groups.finished.push({ key: entry.key, project, agent, entry, asks: null, finishedAt: end.at });
            }
        }
    }

    const ended = (row: HomeRow): number => row.finishedAt ?? row.agent.node.activity ?? 0;
    groups.finished.sort((before, next) => ended(next) - ended(before));
    groups.finished = groups.finished.filter((row, index) => index < FINISHED_ROWS || row.agent.node.finished === true);

    return groups;
}
