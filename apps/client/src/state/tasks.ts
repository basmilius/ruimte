import { TaskSchema, type FromMachine, type Task } from '@ruimte/contracts';
import i18next from 'i18next';
import { create } from 'zustand';
import { useEndpointId } from './current-endpoint';

export type TasksById = Readonly<Record<string, Task>>;

/* A task with a word of a newer machine in it, its status above all, stays out: a line or a mark would show it wrong. */
export function readableTask(task: FromMachine<Task>): Task | null {
    const read = TaskSchema.safeParse(task);

    return read.success ? read.data : null;
}

interface TasksStore {
    /* Per machine, the tasks it told this client about, by task id. */
    byEndpoint: Readonly<Record<string, TasksById>>;
    /* What one project of a machine answered; tasks of that project it no longer lists are gone. */
    setProjectTasks(endpointId: string, projectId: string, tasks: readonly Task[]): void;
    putTask(endpointId: string, task: Task): void;
    forget(endpointId: string): void;
}

export const useTasks = create<TasksStore>((set, get) => ({
    byEndpoint: {},
    setProjectTasks(endpointId, projectId, tasks) {
        const kept = Object.values(get().byEndpoint[endpointId] ?? {}).filter((task) => task.projectId !== projectId);
        set({ byEndpoint: { ...get().byEndpoint, [endpointId]: Object.fromEntries([...kept, ...tasks].map((task) => [task.id, task])) } });
    },
    putTask(endpointId, task) {
        const current = get().byEndpoint[endpointId] ?? {};
        set({ byEndpoint: { ...get().byEndpoint, [endpointId]: { ...current, [task.id]: task } } });
    },
    forget(endpointId) {
        const { [endpointId]: _gone, ...rest } = get().byEndpoint;
        set({ byEndpoint: rest });
    }
}));

interface TasksByNode {
    parent: ReadonlyMap<string, readonly Task[]>;
    child: ReadonlyMap<string, readonly Task[]>;
}

const NO_TASKS: readonly Task[] = [];
const byNode = new WeakMap<TasksById, TasksByNode>();

function groupBy(tasks: readonly Task[], nodeOf: (task: Task) => string): Map<string, Task[]> {
    const groups = new Map<string, Task[]>();

    for (const task of tasks) {
        const group = groups.get(nodeOf(task));

        if (group === undefined) {
            groups.set(nodeOf(task), [task]);
        } else {
            group.push(task);
        }
    }

    return groups;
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
