import { statusWordOf, subagentTitle, taskStatusWord } from '@adecore/agents-react/chat';
import type { ChatStatuses } from '@adecore/agents-react/state';
import { HOST_TASK_ORIGIN, taskIdOfRow, taskRowId, type AgentKind, type ChatSubagentItem, type ChatSubagentSummary, type Task } from '@ruimte/contracts';
import { nodeWork } from '@/state/agent-work';
import { childNeedsYou } from '@/state/delegation';
import type { Endpoint } from '@/state/endpoints';
import { endpointKey, endpointOfNodeIn } from '@/state/keys';
import type { SessionsByKey } from '@/state/sessions';
import type { TasksById } from '@/state/tasks';
import { waitDetailsOf, type WaitDetails } from '@/state/waiting';

export interface TreeStores {
    readonly endpoints: readonly Endpoint[];
    readonly tasks: Readonly<Record<string, TasksById>>;
    readonly chats: ChatStatuses;
    readonly sessions: SessionsByKey;
    readonly waitingSince: ReadonlyMap<string, number>;
}

/* `delegating` is an agent whose own turn is over while the agents or commands it started go on. */
export type TreeAgentState = 'running' | 'delegating' | 'waiting' | 'paused' | 'done' | 'failed' | 'cancelled';

/* What a row in the thread and the short form a machine sends of it both say of an agent. */
type AgentCall = Pick<ChatSubagentItem, 'toolUseId' | 'status' | 'stopped' | 'origin' | 'childId' | 'native'>;

export interface TreeAgent {
    /* The node of an agent with a chat or terminal of its own, or the call of one the CLI runs itself. */
    readonly id: string;
    readonly title: string;
    readonly state: TreeAgentState;
    /* What it waits on a person for; null in every other state. */
    readonly wait: WaitDetails | null;
    /* What a failed one left behind; null when it left nothing, and in every other state. */
    readonly failure: string | null;
    /* 0 when nothing says it. */
    readonly startedAt: number;
    readonly endedAt: number | null;
    /* When the limit lifts that a paused one stopped on. */
    readonly resumesAt: number | null;
    /* The chat that started it, and the machine that chat runs on. */
    readonly openedBy: string;
    readonly openerMachine: string;
    /* The one it runs on itself. */
    readonly machine: string;
    /* The row of the chat that started it, which stopping it goes by; null when that chat no longer has one and no task is open. */
    readonly call: AgentCall | null;
    /* False for one the CLI runs itself, whose conversation is read in the chat that started it. */
    readonly ownChat: boolean;
    readonly task: Task | null;
    readonly provider: AgentKind | null;
    readonly model: string | null;
    readonly agents: readonly TreeAgent[];
}

const SETTLED: readonly TreeAgentState[] = ['done', 'failed', 'cancelled'];

/*
 * The agents of a chat, each with the ones it started under it, in the order they were started, so a row never
 * moves. `items` are the rows of the chat's own thread; below those, the tasks and what each chat's machine says of it.
 */
export function agentTree(chatId: string, items: readonly ChatSubagentItem[], stores: TreeStores, endpointId: string): TreeAgent[] {
    const seen = new Set([chatId]);
    const calls = new Set(items.map((item) => item.toolUseId));
    const taskOf = (item: ChatSubagentItem): Task | null => {
        const taskId = taskIdOfRow(item);

        return taskId === null ? null : (stores.tasks[endpointId]?.[taskId] ?? null);
    };
    // A task handed on to another account keeps its row and names a new child, which only the task itself says.
    const childOf = (item: ChatSubagentItem): string | undefined => taskOf(item)?.childId ?? item.childId;
    // An agent that was given more work has a row for each task, and stands once in the place of its first.
    const latest = new Map(items.flatMap((item) => (item.childId === undefined ? [] : [[childOf(item)!, item] as const])));

    const itemAgents = (parentToolUseId: string | undefined): TreeAgent[] =>
        items.flatMap((item) => {
            const parent = item.parentToolUseId !== undefined && calls.has(item.parentToolUseId) ? item.parentToolUseId : undefined;

            if (parent !== parentToolUseId || item.toolUseId === parentToolUseId) {
                return [];
            }

            if (item.childId === undefined) {
                return [nativeAgent(item, chatId, endpointId, itemAgents(item.toolUseId))];
            }

            const childId = childOf(item)!;

            if (seen.has(childId)) {
                return [];
            }

            seen.add(childId);

            const row = latest.get(childId)!;

            const task = taskOf(row);

            if (wasHandedOn(row, task, chatId)) {
                return [];
            }

            // A fork copies the rows of the tasks its original gave. Only the original's follow the task, so only there a stop is sure to reach the agent.
            const call = task === null || task.parentId === chatId ? row : null;

            return [{ ...nodeAgent(childId, row, task, chatId, endpointId, stores, seen), call }];
        });

    return itemAgents(undefined);
}

/* A chat that went on in another account's fork stopped following the agents that fork took over, so its row ended before the task did. */
function wasHandedOn(row: ChatSubagentItem, task: Task | null, chatId: string): boolean {
    return (
        task !== null &&
        task.parentId !== chatId &&
        row.stopped === true &&
        row.finishedAt !== undefined &&
        (task.settledAt === null || row.finishedAt < task.settledAt)
    );
}

/* `since` is when the chat got the work it is on, so what it started for an earlier task is left out. */
function agentsUnder(chatId: string, machine: string, since: number, stores: TreeStores, seen: Set<string>): TreeAgent[] {
    const summaries = (stores.chats[endpointKey(machine, chatId)]?.info.subagents ?? []) as readonly ChatSubagentSummary[];
    const rows = new Map(
        summaries.flatMap((summary) => {
            const taskId = taskIdOfRow(summary);

            return taskId === null ? [] : [[taskId, summary] as const];
        })
    );
    const tasks = stores.tasks[machine] ?? {};
    // The newest row of each agent whose task this client does not know. A known task says itself which agent has it.
    const untold = new Map(
        summaries.flatMap((summary) => {
            const taskId = taskIdOfRow(summary);

            return summary.childId === undefined || (taskId !== null && tasks[taskId] !== undefined) ? [] : [[summary.childId, summary] as const];
        })
    );
    const given = Object.values(tasks)
        .filter((task) => task.parentId === chatId && (task.status === 'open' || task.createdAt >= since || rows.has(task.id)))
        .sort((left, right) => left.createdAt - right.createdAt);
    const newest = new Map(given.map((task) => [task.childId, task]));
    const natives = summaries.filter((summary) => summary.childId === undefined && taskIdOfRow(summary) === null);
    const calls = new Set(natives.map((summary) => summary.toolUseId));

    const own = (parentToolUseId: string | undefined): TreeAgent[] =>
        natives
            .filter((summary) => {
                const parent = summary.parentToolUseId !== undefined && calls.has(summary.parentToolUseId) ? summary.parentToolUseId : undefined;

                return parent === parentToolUseId && summary.toolUseId !== parentToolUseId;
            })
            .map((summary) => nativeAgent(summary, chatId, machine, own(summary.toolUseId)));

    const tasked = [...newest.values()].flatMap((task) => {
        // A settled agent that runs again got a task this client has yet to hear of.
        if (seen.has(task.childId) || (task.status !== 'open' && untold.get(task.childId)?.status === 'running')) {
            return [];
        }

        seen.add(task.childId);

        return [nodeAgent(task.childId, rows.get(task.id) ?? openCall(task), task, chatId, machine, stores, seen)];
    });

    const untasked = [...untold].flatMap(([childId, summary]) => {
        if (seen.has(childId)) {
            return [];
        }

        seen.add(childId);

        return [nodeAgent(childId, summary, null, chatId, machine, stores, seen)];
    });

    // A machine dates a task and never a sub-agent of the CLI's own, so between the two there is no order to keep.
    return [...tasked, ...untasked, ...own(undefined)];
}

/* The row a chat has for a task it gave, for one its short form leaves out: that names only so many, and the machine finds the row by this id all the same. */
function openCall(task: Task): ChatSubagentSummary | null {
    return task.status !== 'open'
        ? null
        : {
              id: taskRowId(task.id),
              toolUseId: taskRowId(task.id),
              title: task.title,
              status: 'running',
              origin: HOST_TASK_ORIGIN,
              childId: task.childId
          };
}

function nodeAgent(
    id: string,
    call: ChatSubagentItem | ChatSubagentSummary | null,
    task: Task | null,
    openedBy: string,
    openerMachine: string,
    stores: TreeStores,
    seen: Set<string>
): TreeAgent {
    const { endpoints, chats, sessions, tasks, waitingSince } = stores;
    const machine = endpointOfNodeIn(endpoints, task ?? {}, openerMachine);
    const key = endpointKey(machine, id);
    const info = chats[key]?.info;
    const node = { id, kind: info === undefined && sessions[key] !== undefined ? 'terminal' : 'chat' } as const;
    const word = task !== null ? taskStatusWord(task) : call === null ? 'done' : statusWordOf(call, null);
    const waits = (task === null ? word === 'running' : task.status === 'open') && childNeedsYou(key, sessions, chats);
    const work = word === 'running' ? nodeWork(node, sessions, chats, machine, tasks[machine]) : null;
    const state = waits ? 'waiting' : work === 'held' ? 'paused' : work === 'delegating' || work === 'background' ? 'delegating' : word;
    const item = call !== null && 'kind' in call ? call : null;

    return {
        id,
        title: task?.title || titleOf(call),
        state,
        wait: waits ? waitDetailsOf(node, sessions, chats, waitingSince, machine) : null,
        failure: state === 'failed' ? (task?.result?.text ?? item?.result ?? null) : null,
        startedAt: task?.createdAt ?? item?.startedAt ?? 0,
        endedAt: task?.settledAt ?? item?.finishedAt ?? null,
        resumesAt: state === 'paused' ? (task?.paused?.until ?? null) : null,
        openedBy,
        openerMachine,
        machine,
        call,
        ownChat: true,
        task,
        provider: info?.provider ?? sessions[key]?.agent?.kind ?? null,
        model: info?.model ?? info?.selection.model ?? null,
        // Two machines keep two clocks, so a time of one says nothing about a task of the other.
        agents: agentsUnder(id, machine, machine === openerMachine ? (task?.createdAt ?? 0) : 0, stores, seen)
    };
}

function nativeAgent(call: ChatSubagentItem | ChatSubagentSummary, openedBy: string, openerMachine: string, agents: readonly TreeAgent[]): TreeAgent {
    const item = 'kind' in call ? call : null;

    return {
        id: call.toolUseId,
        title: titleOf(call),
        state: statusWordOf(call, null),
        wait: null,
        failure: call.status === 'failed' ? (item?.result ?? item?.summary ?? null) : null,
        startedAt: item?.startedAt ?? 0,
        endedAt: item?.finishedAt ?? null,
        resumesAt: null,
        openedBy,
        openerMachine,
        machine: openerMachine,
        call,
        ownChat: false,
        task: null,
        provider: null,
        model: item?.model ?? null,
        agents
    };
}

function titleOf(call: ChatSubagentItem | ChatSubagentSummary | null): string {
    return call === null ? '' : 'kind' in call ? subagentTitle(call) : call.title;
}

/* These agents and every one below them. */
export function everyAgent(agents: readonly TreeAgent[]): TreeAgent[] {
    return agents.flatMap((agent) => [agent, ...everyAgent(agent.agents)]);
}

export function isSettled(agent: TreeAgent): boolean {
    return SETTLED.includes(agent.state);
}

/*
 * The first agent below this one a person should see: one that waits on them, else one that failed under an agent that
 * settled. While that agent is still at work, the failure is its own to deal with.
 */
export function troubleBelow(agent: TreeAgent): TreeAgent | null {
    const below = everyAgent(agent.agents);

    return below.find(({ state }) => state === 'waiting') ?? (isSettled(agent) ? below.find(({ state }) => state === 'failed') : undefined) ?? null;
}

/* Whether a row may fold away with the finished ones: nothing in it failed and nothing in it still goes on. */
export function isFinished(agent: TreeAgent): boolean {
    return [agent, ...everyAgent(agent.agents)].every((one) => isSettled(one) && one.state !== 'failed');
}

export interface TreeCount {
    readonly total: number;
    readonly done: number;
    readonly active: number;
    readonly waiting: number;
}

export function countAgents(agents: readonly TreeAgent[]): TreeCount {
    const all = everyAgent(agents);

    return {
        total: all.length,
        done: all.filter(({ state }) => state === 'done').length,
        active: all.filter((agent) => !isSettled(agent)).length,
        waiting: all.filter(({ state }) => state === 'waiting').length
    };
}

/* The one state the pill shows for all of them. */
export function summaryState(agents: readonly TreeAgent[]): TreeAgentState {
    const states = new Set(everyAgent(agents).map(({ state }) => state));

    return (['waiting', 'running', 'delegating', 'paused', 'failed', 'cancelled'] as const).find((state) => states.has(state)) ?? 'done';
}
