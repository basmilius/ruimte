import type { ChatStatuses } from '@adecore/agents-react/state';
import { chatActivity, sessionStatus, type Task } from '@ruimte/contracts';
import { endpointKey, endpointOfNode } from '@/state/keys';
import type { SessionsByKey } from '@/state/sessions';
import { agentsOpenedBy, tasksGivenBy, type TasksById, type useTasks } from '@/state/tasks';
import { waitDate } from '@/state/waiting-date';

/* Why a child an agent delegated to holds still: it waits on a person, or its last turn stopped on a limit. */
export type ChildWait = { kind: 'needs-you'; task: Task; since: number } | { kind: 'paused'; task: Task; limit: 'usage' | 'overload'; until: number | null };

/* The tasks this node gave that are still open, oldest first. */
export function openChildTasks(tasks: TasksById | undefined, parentId: string): Task[] {
    return tasksGivenBy(tasks, parentId)
        .filter((task) => task.status === 'open')
        .sort((before, next) => before.createdAt - next.createdAt);
}

/* An agent below a chat whose cards show in that chat, the task it was given and the machine it runs on. */
export interface Delegate {
    endpointId: string;
    task: Task;
}

/*
 * The agents below this chat, at any depth. One in no view counts after its task settled too: a card outlives the
 * turn that raised it, and a task settles with that turn. One among `placed` then asks where it stands.
 */
export function delegatesOf(chatId: string, byEndpoint: Readonly<Record<string, TasksById>>, endpointId: string, placed: ReadonlySet<string>): Delegate[] {
    const found: Delegate[] = [];
    const seen = new Set([endpointKey(endpointId, chatId)]);

    const visit = (parentId: string, machine: string): void => {
        // The newest task first, since an agent given several is called what it works on now.
        const given = tasksGivenBy(byEndpoint[machine], parentId)
            .filter((task) => task.status === 'open' || !placed.has(task.childId))
            .sort((before, next) => next.createdAt - before.createdAt);

        for (const task of given) {
            const childMachine = endpointOfNode(task, machine);
            const key = endpointKey(childMachine, task.childId);

            if (seen.has(key)) {
                continue;
            }

            seen.add(key);
            found.push({ endpointId: childMachine, task });
            visit(task.childId, childMachine);
        }
    };

    visit(chatId, endpointId);

    return found;
}

export interface HiddenChild {
    endpointId: string;
    id: string;
}

/*
 * The agents in no view below this node, at any depth and whether or not they were given a task. It stops at one among
 * `placed`, which has the agents below it to itself.
 */
export function hiddenAgentsBelow(
    nodeId: string,
    { byEndpoint, agentsByEndpoint }: Pick<ReturnType<typeof useTasks.getState>, 'byEndpoint' | 'agentsByEndpoint'>,
    endpointId: string,
    placed: ReadonlySet<string>
): HiddenChild[] {
    const found = new Map<string, HiddenChild>();

    const visit = (parentId: string, machine: string): void => {
        const children = [
            ...tasksGivenBy(byEndpoint[machine], parentId).map((task) => ({ endpointId: endpointOfNode(task, machine), id: task.childId })),
            // An agent on another machine always has a task, so one without is on its parent's.
            ...agentsOpenedBy(agentsByEndpoint[machine], parentId).map((agent) => ({ endpointId: machine, id: agent.nodeId }))
        ];

        for (const child of children) {
            const key = endpointKey(child.endpointId, child.id);

            if (!placed.has(child.id) && !found.has(key)) {
                found.set(key, child);
                visit(child.id, child.endpointId);
            }
        }
    };

    visit(nodeId, endpointId);

    return [...found.values()];
}

/* Why the child of this task holds still, or null while it goes on. `endpointId` is the machine that keeps the task. */
export function taskWait(task: Task, sessions: SessionsByKey, chats: ChatStatuses, endpointId: string): ChildWait | null {
    const key = endpointKey(endpointOfNode(task, endpointId), task.childId);

    if (childNeedsYou(key, sessions, chats)) {
        return { kind: 'needs-you', task, since: waitDate(chats[key]?.info.requests ?? [], undefined, sessions[key]?.agent?.updatedAt) };
    }

    return task.paused === undefined ? null : { kind: 'paused', task, limit: task.paused.kind, until: task.paused.until ?? null };
}

/*
 * Whether nothing goes on behind this task: its child waits on a person or on a limit, or only on tasks of its
 * own that all hold still. A child nobody heard from counts as going on.
 */
export function taskHeld(
    task: Task,
    tasks: TasksById | undefined,
    sessions: SessionsByKey,
    chats: ChatStatuses,
    endpointId: string,
    seen: ReadonlySet<string> = new Set()
): boolean {
    if (seen.has(task.id)) {
        return true;
    }

    const machine = endpointOfNode(task, endpointId);
    const info = chats[endpointKey(machine, task.childId)]?.info;
    const activity = info === undefined ? null : chatActivity(info);

    if (activity === 'working' || activity === 'delegating' || activity === 'background') {
        return false;
    }

    const wait = taskWait(task, sessions, chats, endpointId);

    // Only a direct child that asks is named beside its parent, so one further down leaves the parent at work.
    if (wait?.kind === 'needs-you' && seen.size > 0) {
        return false;
    }

    // A child on another machine keeps the tasks it gave there.
    const own = machine === endpointId ? openChildTasks(tasks, task.childId) : [];
    const waits = wait !== null || (info !== undefined && own.length > 0);
    const passed = new Set(seen).add(task.id);

    return waits && own.every((child) => taskHeld(child, tasks, sessions, chats, endpointId, passed));
}

/*
 * The child of this node a person should look at, read from the child's own status and never written to
 * the parent's. A child that waits on a person comes before one paused on a limit, the longest wait first.
 * `endpointId` is the parent's machine, which keeps its tasks; a child elsewhere names its own.
 */
export function childWaitOf(
    parentId: string,
    tasks: TasksById | undefined,
    sessions: SessionsByKey,
    chats: ChatStatuses,
    endpointId: string
): ChildWait | null {
    let waiting: Extract<ChildWait, { kind: 'needs-you' }> | null = null;
    let paused: ChildWait | null = null;

    for (const task of openChildTasks(tasks, parentId)) {
        const wait = taskWait(task, sessions, chats, endpointId);

        if (wait?.kind === 'needs-you') {
            waiting = waiting === null || wait.since < waiting.since ? wait : waiting;
        } else {
            paused ??= wait ?? pausedBelow(task, tasks, sessions, chats, endpointId);
        }
    }

    return waiting ?? paused;
}

/* The limit a child that holds still on its own sub-agents waits out, so its parent can say it too. */
function pausedBelow(task: Task, tasks: TasksById | undefined, sessions: SessionsByKey, chats: ChatStatuses, endpointId: string): ChildWait | null {
    if (!taskHeld(task, tasks, sessions, chats, endpointId)) {
        return null;
    }

    const below = openChildTasks(tasks, task.childId);

    return below.map((child) => taskWait(child, sessions, chats, endpointId)).find((wait) => wait !== null) ?? null;
}

/*
 * Whether this node waits on a person through a child agent that no count holds of its own, such as a
 * hidden agent, which stands in no view. A child among `counted` already counts where it stands.
 */
export function waitsThroughChild(
    parentId: string,
    tasks: TasksById | undefined,
    sessions: SessionsByKey,
    chats: ChatStatuses,
    endpointId: string,
    counted: ReadonlySet<string>
): boolean {
    return openChildTasks(tasks, parentId).some(
        (task) => !counted.has(task.childId) && childNeedsYou(endpointKey(endpointOfNode(task, endpointId), task.childId), sessions, chats)
    );
}

export function childNeedsYou(key: string, sessions: SessionsByKey, chats: ChatStatuses): boolean {
    const chat = chats[key]?.info;

    return chat === undefined ? sessionStatus(sessions[key]) === 'needs-you' : chat.status === 'needs-you' || (chat.requests ?? []).length > 0;
}
