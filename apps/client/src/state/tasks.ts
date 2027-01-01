import { TaskSchema, type FromMachine, type OpenedAgent, type Task } from '@ruimte/contracts';
import i18next from 'i18next';
import { create } from 'zustand';
import { useEndpointId } from './current-endpoint';

export type TasksById = Readonly<Record<string, Task>>;
export type OpenedAgentsById = Readonly<Record<string, OpenedAgent>>;

/* A task with a word of a newer machine in it, its status above all, stays out: a line or a mark would show it wrong. */
export function readableTask(task: FromMachine<Task>): Task | null {
    const read = TaskSchema.safeParse(task);

    return read.success ? read.data : null;
}

interface TasksStore {
    /* Per machine, the tasks it told this client about, by task id. */
    byEndpoint: Readonly<Record<string, TasksById>>;

    /* Per machine, the agents in no view by node id, with or without a task. Empty for a machine that does not name them. */
    agentsByEndpoint: Readonly<Record<string, OpenedAgentsById>>;

    /* What one project of a machine answered; tasks and agents of that project it no longer lists are gone. */
    setProjectTasks(endpointId: string, projectId: string, tasks: readonly Task[], agents?: readonly OpenedAgent[]): void;
    putTask(endpointId: string, task: Task): void;
    putAgent(endpointId: string, agent: OpenedAgent): void;
    forget(endpointId: string): void;
}

export const useTasks = create<TasksStore>((set, get) => ({
    byEndpoint: {},
    agentsByEndpoint: {},
    setProjectTasks(endpointId, projectId, tasks, agents = []) {
        const { byEndpoint, agentsByEndpoint } = get();
        const kept = Object.values(byEndpoint[endpointId] ?? {}).filter((task) => task.projectId !== projectId);
        const keptAgents = Object.values(agentsByEndpoint[endpointId] ?? {}).filter((agent) => agent.projectId !== projectId);

        set({
            byEndpoint: { ...byEndpoint, [endpointId]: Object.fromEntries([...kept, ...tasks].map((task) => [task.id, task])) },
            agentsByEndpoint: { ...agentsByEndpoint, [endpointId]: Object.fromEntries([...keptAgents, ...agents].map((agent) => [agent.nodeId, agent])) }
        });
    },
    putTask(endpointId, task) {
        const current = get().byEndpoint[endpointId] ?? {};
        set({ byEndpoint: { ...get().byEndpoint, [endpointId]: { ...current, [task.id]: task } } });
    },
    putAgent(endpointId, agent) {
        const { agentsByEndpoint } = get();
        set({ agentsByEndpoint: { ...agentsByEndpoint, [endpointId]: { ...agentsByEndpoint[endpointId], [agent.nodeId]: agent } } });
    },
    forget(endpointId) {
        const { [endpointId]: _gone, ...rest } = get().byEndpoint;
        const { [endpointId]: _goneAgents, ...agents } = get().agentsByEndpoint;
        set({ byEndpoint: rest, agentsByEndpoint: agents });
    }
}));

interface TasksByNode {
    parent: ReadonlyMap<string, readonly Task[]>;
    child: ReadonlyMap<string, readonly Task[]>;
}

const NO_TASKS: readonly Task[] = [];
const byNode = new WeakMap<TasksById, TasksByNode>();

function groupBy<Item>(items: readonly Item[], nodeOf: (item: Item) => string): Map<string, Item[]> {
    const groups = new Map<string, Item[]>();

    for (const item of items) {
        const group = groups.get(nodeOf(item));

        if (group === undefined) {
            groups.set(nodeOf(item), [item]);
        } else {
            group.push(item);
        }
    }

    return groups;
}

const NO_AGENTS: readonly OpenedAgent[] = [];
const byOpener = new WeakMap<OpenedAgentsById, ReadonlyMap<string, readonly OpenedAgent[]>>();

/* The agents in no view this node opened, grouped once for each list the store holds, as the tasks are. */
export function agentsOpenedBy(agents: OpenedAgentsById | undefined, nodeId: string): readonly OpenedAgent[] {
    if (agents === undefined) {
        return NO_AGENTS;
    }

    const grouped = byOpener.get(agents) ?? groupBy(Object.values(agents), (agent) => agent.openedBy);
    byOpener.set(agents, grouped);

    return grouped.get(nodeId) ?? NO_AGENTS;
}

/*
 * The tasks of a machine by the node that gave them and the node that has them. Asked for every agent on every status,
 * while a machine keeps thousands of settled tasks, so they are grouped once for each list the store holds.
 */
function groupedTasks(tasks: TasksById): TasksByNode {
    const known = byNode.get(tasks);

    if (known !== undefined) {
        return known;
    }

    const all = Object.values(tasks);
    const grouped = { parent: groupBy(all, (task) => task.parentId), child: groupBy(all, (task) => task.childId) };
    byNode.set(tasks, grouped);

    return grouped;
}

/* The tasks this node gave, whatever became of them. */
export function tasksGivenBy(tasks: TasksById | undefined, parentId: string): readonly Task[] {
    return tasks === undefined ? NO_TASKS : (groupedTasks(tasks).parent.get(parentId) ?? NO_TASKS);
}

/* The newest of these tasks, since a node given a task twice shows the one it works on now. */
function newest(tasks: readonly Task[]): Task | null {
    let found: Task | null = null;

    for (const task of tasks) {
        if (found === null || task.createdAt >= found.createdAt) {
            found = task;
        }
    }

    return found;
}

/* The task a node was opened with, for the mark on its header and on its sidebar row. */
export function childTask(tasks: TasksById | undefined, childId: string): Task | null {
    return tasks === undefined ? null : newest(groupedTasks(tasks).child.get(childId) ?? NO_TASKS);
}

export function edgeTask(tasks: TasksById | undefined, from: string, to: string): Task | null {
    return newest(tasksGivenBy(tasks, from).filter((task) => task.childId === to));
}

export function useChildTask(childId: string): Task | null {
    const endpointId = useEndpointId();
    return useTasks((s) => childTask(s.byEndpoint[endpointId], childId));
}

/* The word a line carries while it stands for a task: "task" while it is open, and how it ended after. */
export function taskEdgeLabel(status: Task['status']): string {
    return i18next.t(`state:taskEdge.${status}`);
}
