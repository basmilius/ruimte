import type { AgentLineageStore, TaskStore } from '@adecore/agents/coordination';
import type { SessionUsage, UsageService, UsageSession } from '@adecore/agents/usage';
import { totalTokensOf, UsageProviderSchema, type AgentSpent, type AgentUsageResult, type ChatInfo, type Task } from '@ruimte/contracts';
import { mapLimited } from '../map-limited.ts';
import type { AgentSessions, AgentSessionStore } from './agent-sessions.ts';

const PARALLEL_READS = 8;

/* The CLIs whose fork copies the transcript, message by message; the others leave what came before with the original. */
const COPIES_TRANSCRIPT: ReadonlySet<string> = new Set(['claude', 'anthropic-claude-api']);

type KnownChat = Pick<ChatInfo, 'provider' | 'agentSessionId' | 'createdAt' | 'forkOf'>;

export interface AgentUsageDeps {
    usage: Pick<UsageService, 'sessions'>;
    kept: Pick<AgentSessionStore, 'get' | 'all'>;
    tasks: Pick<TaskStore, 'all'>;
    lineage: Pick<AgentLineageStore, 'startedBy' | 'descendants'>;
    /* What a chat says of itself, in memory or on disk; null for a node that is no chat of this machine. */
    chat(nodeId: string): Promise<KnownChat | null>;
    /* The session of the CLI in a terminal. */
    terminal(nodeId: string): UsageSession | { provider: string; sessionId: string } | null;
    /* The title a node goes by now, or null for one no project places. */
    titleOf(nodeId: string): string | null;
    now(): number;
}

interface Agent {
    nodeId: string;
    openedBy: string | null;
    task: Task | undefined;
}

/* The node and every agent under it, each below the one that opened it, in the order they were started. */
function treeOf(root: string, { kept, tasks, lineage, titleOf }: AgentUsageDeps): Agent[] {
    // The first task a node got is the one it was opened with.
    const firstTasks = new Map<string, Task>();

    for (const task of tasks.all()) {
        if (!firstTasks.has(task.childId)) {
            firstTasks.set(task.childId, task);
        }
    }

    const openerOf = (nodeId: string): string | null => {
        const opener = lineage.startedBy(nodeId) ?? kept.get(nodeId)?.openedBy;

        if (opener !== undefined) {
            return opener;
        }

        // A task may also go to a chat a person started, which is no agent of the one that gave it.
        return titleOf(nodeId) !== null || kept.get(nodeId) !== undefined ? null : (firstTasks.get(nodeId)?.parentId ?? null);
    };

    const startOf = (nodeId: string): number => firstTasks.get(nodeId)?.createdAt ?? kept.get(nodeId)?.createdAt ?? Number.POSITIVE_INFINITY;
    const children = new Map<string, string[]>();

    for (const nodeId of new Set([...firstTasks.keys(), ...kept.all().map((record) => record.nodeId), ...lineage.descendants(root)])) {
        const opener = openerOf(nodeId);

        if (opener !== null) {
            children.set(opener, [...(children.get(opener) ?? []), nodeId]);
        }
    }

    const agents: Agent[] = [];
    const seen = new Set<string>();

    const visit = (nodeId: string, openedBy: string | null): void => {
        if (seen.has(nodeId)) {
            return;
        }

        seen.add(nodeId);
        agents.push({ nodeId, openedBy, task: firstTasks.get(nodeId) });

        for (const child of (children.get(nodeId) ?? []).sort((left, right) => startOf(left) - startOf(right))) {
            visit(child, nodeId);
        }
    };

    visit(root, null);

    return agents;
}

function sessionsOf(kept: AgentSessions | undefined, current: { provider: string; sessionId: string } | null): UsageSession[] {
    const known = new Map([...(kept?.sessions ?? []), ...(current === null ? [] : [current])].map((session) => [keyOf(session), session]));

    return [...known.values()].flatMap(({ provider, sessionId }) => {
        const read = UsageProviderSchema.safeParse(provider);

        return read.success ? [{ provider: read.data, sessionId }] : [];
    });
}

function keyOf({ provider, sessionId }: { provider: string; sessionId: string }): string {
    return `${provider}\0${sessionId}`;
}

function spentOn(usages: readonly SessionUsage[], shared: boolean): AgentSpent | null {
    if (usages.length === 0) {
        return null;
    }

    const costs = usages.flatMap(({ costUsd }) => (costUsd === null ? [] : [costUsd]));

    return {
        tokens: usages.reduce((sum, { totals }) => sum + totalTokensOf(totals), 0),
        costUsd: costs.length === 0 ? null : costs.reduce((sum, cost) => sum + cost, 0),
        partial: costs.length > 0 && (costs.length < usages.length || usages.some(({ partial }) => partial)),
        ...(shared ? { shared } : {}),
        models: [...new Set(usages.flatMap(({ models }) => models.map(({ model }) => model)))]
    };
}

/*
 * What a node and every agent under it used, read on request. An agent another machine runs is unknown
 * here, and so is one nothing was counted for: neither is a zero.
 */
export async function agentUsage(deps: AgentUsageDeps, nodeId: string): Promise<AgentUsageResult> {
    const at = deps.now();
    const agents = treeOf(nodeId, deps);

    // A session two rows went on in, as a chat opened twice from one transcript, counts for the first.
    const counted = new Set<string>();
    const asked = (
        await mapLimited(agents, PARALLEL_READS, async (agent) => {
            const elsewhere = agent.task?.machine !== undefined;

            return { ...agent, elsewhere, chat: elsewhere ? null : await deps.chat(agent.nodeId) };
        })
    ).map((agent) => {
        const { chat, elsewhere } = agent;
        const kept = deps.kept.get(agent.nodeId);
        const current =
            chat === null ? deps.terminal(agent.nodeId) : chat.agentSessionId === null ? null : { provider: chat.provider, sessionId: chat.agentSessionId };

        const sessions = elsewhere ? [] : sessionsOf(kept, current).filter((session) => !counted.has(keyOf(session)));

        for (const session of sessions) {
            counted.add(keyOf(session));
        }

        return { ...agent, kept, sessions, forkOf: chat?.forkOf?.chatId ?? kept?.forkOf };
    });

    const usages = new Map((await deps.usage.sessions(asked.flatMap(({ sessions }) => sessions))).map((usage) => [keyOf(usage), usage]));
    const forked = new Set([...deps.kept.all(), ...asked].flatMap(({ forkOf }) => (forkOf === undefined ? [] : [forkOf])));

    return {
        at,
        agents: asked.map(({ nodeId: id, openedBy, task, chat, kept, sessions, forkOf }) => ({
            nodeId: id,
            openedBy,
            title: task?.title ?? deps.titleOf(id) ?? kept?.title ?? '',
            startedAt: task?.createdAt ?? chat?.createdAt ?? kept?.createdAt ?? null,
            spent: spentOn(
                sessions.flatMap((session) => usages.get(keyOf(session)) ?? []),
                (forkOf !== undefined || forked.has(id)) && sessions.some(({ provider }) => COPIES_TRANSCRIPT.has(provider))
            )
        }))
    };
}
