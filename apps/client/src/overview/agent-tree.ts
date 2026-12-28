import type { AgentSpent, AgentUsageResult, Task } from '@ruimte/contracts';
import type { TasksById } from '@/state/tasks';

export interface TreeAgent {
    id: string;
    /* 0 for the chat the tree is of. */
    depth: number;
    /* As its machine keeps it, for an agent no task and no node names any more. */
    title: string;
    /* The task it was opened with; absent for the chat itself and for an agent whose task went with the chat that gave it. */
    task: Task | undefined;
    /* Null when the machine does not know, undefined while it did not say. */
    spent: AgentSpent | null | undefined;
}

export interface TreeTotal {
    tokens: number;
    /* Null when nothing in the tree has a price. */
    costUsd: number | null;
    /* Something in the tree is not in the cost, so it is a lower bound. */
    partial: boolean;
    unpriced: number;
    unknown: number;
    shared: boolean;
}

/*
 * The chat and the agents under it, each below the one that opened it, in the order they were started, so
 * a row never moves. The machine knows who opened whom; until it answered, and on a machine that cannot,
 * the tasks say it. An agent started since the answer is added from its task, with its cost still to be read.
 */
export function agentTree(chatId: string, tasks: TasksById | undefined, usage: AgentUsageResult | null): TreeAgent[] {
    const given = Object.values(tasks ?? {}).sort((left, right) => left.createdAt - right.createdAt);
    const firstTask = new Map<string, Task>();
    const children = new Map<string, string[]>();
    const answered = new Map(usage?.agents.map((agent) => [agent.nodeId, agent]));

    for (const task of given) {
        if (!firstTask.has(task.childId)) {
            firstTask.set(task.childId, task);
        }
    }

    for (const agent of answered.values()) {
        if (agent.openedBy !== null) {
            children.set(agent.openedBy, [...(children.get(agent.openedBy) ?? []), agent.nodeId]);
        }
    }

    for (const [childId, task] of firstTask) {
        if (!answered.has(childId) && (usage === null || task.createdAt > usage.at)) {
            children.set(task.parentId, [...(children.get(task.parentId) ?? []), childId]);
        }
    }

    const agents: TreeAgent[] = [];
    const seen = new Set<string>();

    const visit = (id: string, depth: number): void => {
        if (seen.has(id)) {
            return;
        }

        seen.add(id);
        agents.push({ id, depth, title: answered.get(id)?.title ?? '', task: depth === 0 ? undefined : firstTask.get(id), spent: answered.get(id)?.spent });

        for (const child of children.get(id) ?? []) {
            visit(child, depth + 1);
        }
    };

    visit(chatId, 0);

    return agents;
}

/* What the whole tree used, as far as it is known; null while nothing of it is. */
export function treeTotal(agents: readonly TreeAgent[]): TreeTotal | null {
    const known = agents.flatMap(({ spent }) => (spent == null ? [] : [spent]));

    if (known.length === 0) {
        return null;
    }

    const costs = known.flatMap(({ costUsd }) => (costUsd === null ? [] : [costUsd]));
    const unknown = agents.length - known.length;
    const unpriced = known.length - costs.length;

    return {
        tokens: known.reduce((sum, { tokens }) => sum + tokens, 0),
        costUsd: costs.length === 0 ? null : costs.reduce((sum, cost) => sum + cost, 0),
        partial: unknown > 0 || unpriced > 0 || known.some(({ partial }) => partial),
        unpriced,
        unknown,
        shared: known.some(({ shared }) => shared === true)
    };
}
