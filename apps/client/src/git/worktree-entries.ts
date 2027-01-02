import { useChats, type ChatStatuses } from '@adecore/agents-react/state';
import type { AgentKind, Worktree, WorktreeSet, WorktreeTests } from '@ruimte/contracts';
import { useCardWaits } from '@/attention/card-waits';
import { useProjectNodes, type WorktreeNode } from '@/controllers/worktrees';
import { groupAttention } from '@/state/attention';
import { useEndpointId } from '@/state/current-endpoint';
import { endpointKey } from '@/state/keys';
import { nodeProvider, useSessions, type SessionsByKey } from '@/state/sessions';
import { childTask, useTasks, type TasksById } from '@/state/tasks';
import { useWaitingSince, waitDetailsOf, type WaitDetails } from '@/state/waiting';
import { nodeNames, nodesInWorktree, worktreeSessionsOf } from '@/worktree-rules/worktree-rows';
import { memberWorktree, setAsWorktree, withoutSetMembers } from '@/worktree-rules/worktree-sets';
import { testsFailed } from '@/worktree-rules/worktree-tests';

/* In the order the list shows them: what waits on a person first. */
export const WORKTREE_GROUPS = ['needsYou', 'failed', 'finished', 'working', 'noAgent'] as const;

export type WorktreeGroup = (typeof WORKTREE_GROUPS)[number];

/* What one row of the list shows: a worktree, or a set of them that one agent works in. */
export interface WorktreeEntry {
    /* A set as one worktree. */
    worktree: Worktree;
    set: WorktreeSet | null;
    group: WorktreeGroup;
    /* What the work is called: the agents in it, or the branch while there are none. */
    title: string;
    /* The agent the row stands for: the one that waits, else the one at work, else the one the worktree was made for. */
    agent: WorktreeNode | null;
    provider: AgentKind | null;
    working: boolean;
    /* What the agent waits on a person for; null while none does. */
    wait: WaitDetails | null;
    /* When the group began, where the machine says so. */
    since: number | null;
}

export interface AgentStates {
    sessions: SessionsByKey;
    chats: ChatStatuses;
    tasks: Readonly<Record<string, TasksById>>;
    waitingSince: ReadonlyMap<string, number>;
    cards: ReadonlyMap<string, number>;
    endpointId: string;
}

function testsOf(worktree: Worktree, set: WorktreeSet | null): WorktreeTests[] {
    const each = set === null ? [worktree] : set.members.map((member) => memberWorktree(set, member));

    return each.flatMap(({ tests }) => (tests === undefined ? [] : [tests]));
}

function entryOf(worktree: Worktree, set: WorktreeSet | null, agents: readonly WorktreeNode[], states: AgentStates): WorktreeEntry {
    const { sessions, chats, tasks, waitingSince, cards, endpointId } = states;
    const inside = nodesInWorktree(agents, worktree);
    // A snoozed agent still waits, and its worktree with it.
    const { needsYou, working } = groupAttention(inside, sessions, chats, endpointId, {}, {}, tasks);
    const byId = (id: string | undefined): WorktreeNode | undefined => inside.find((node) => node.id === id);
    const waiting = byId(needsYou[0]);
    const agent = waiting ?? byId(working[0]) ?? byId(worktree.nodeId) ?? inside[0] ?? null;
    const failed = testsOf(worktree, set).filter(testsFailed);
    const wait = waiting === undefined ? null : waitDetailsOf(waiting, sessions, chats, waitingSince, endpointId, cards);
    const entry = {
        worktree,
        set,
        title: agent === null ? worktree.branch : nodeNames([agent, ...inside.filter((node) => node !== agent)]),
        agent,
        provider: agent === null ? null : (nodeProvider(agent, chats, endpointId) ?? sessions[endpointKey(endpointId, agent.id)]?.agent?.kind ?? null),
        working: working.length > 0,
        wait
    };

    // A merge or a rebase that stopped waits on a person too, unless an agent is at it.
    if (wait !== null || (worktree.work?.operation !== undefined && working.length === 0)) {
        return { ...entry, group: 'needsYou', since: wait?.since ?? null };
    }

    if (failed.length > 0) {
        return { ...entry, group: 'failed', since: Math.max(...failed.map(({ result }) => result?.endedAt ?? 0)) };
    }

    if (working.length > 0) {
        return { ...entry, group: 'working', since: null };
    }

    // A chat that never took a turn finished nothing.
    if (agent === null || (agent.kind === 'chat' && (chats[endpointKey(endpointId, agent.id)]?.info.usage.turns ?? 0) === 0)) {
        return { ...entry, group: 'noAgent', since: null };
    }

    return { ...entry, group: 'finished', since: childTask(tasks[endpointId], agent.id)?.settledAt ?? null };
}

/* Every worktree of the project as a row, a set as one. */
export function worktreeEntries(
    worktrees: readonly Worktree[],
    sets: readonly WorktreeSet[],
    nodes: readonly WorktreeNode[],
    states: AgentStates
): WorktreeEntry[] {
    // A terminal counts once an agent ran in it; a plain shell works on nothing.
    const agents = worktreeSessionsOf(nodes).filter(
        (node) => node.kind === 'chat' || (node.kind === 'terminal' && states.sessions[endpointKey(states.endpointId, node.id)]?.agent != null)
    );

    return [
        ...sets.map((set) => entryOf(setAsWorktree(set), set, agents, states)),
        ...withoutSetMembers(worktrees, sets).map((worktree) => entryOf(worktree, null, agents, states))
    ];
}

export function useWorktreeEntries(worktrees: readonly Worktree[], sets: readonly WorktreeSet[]): WorktreeEntry[] {
    const nodes = useProjectNodes();
    const endpointId = useEndpointId();
    const sessions = useSessions((state) => state.byKey);
    const chats = useChats((state) => state.activityByKey);
    const tasks = useTasks((state) => state.byEndpoint);
    const waitingSince = useWaitingSince((state) => state.byKey);
    const cards = useCardWaits();

    return worktreeEntries(worktrees, sets, nodes, { sessions, chats, tasks, waitingSince, cards, endpointId });
}
