import { useDrafts } from '@adecore/agents-react/chat';
import { useChats } from '@adecore/agents-react/state';
import type { AgentStatus } from '@ruimte/contracts';
import { useCardWaits } from '@/attention/card-waits';
import type { AgentWork } from '@/state/agent-work';
import { isUnseen, useAttention } from '@/state/attention';
import { childWaitOf } from '@/state/delegation';
import { activityOf, useNodeActivity } from '@/state/node-activity';
import type { NodeStop } from '@/state/node-stop';
import { useProcessWarnings } from '@/state/processes';
import { useSessions, type StatusOf } from '@/state/sessions';
import { snoozeOf, useSnoozes } from '@/state/snooze';
import { childTask, useTasks } from '@/state/tasks';
import { useWaitingSince, waitDetailsOf } from '@/state/waiting';
import type { SidebarNode } from '@/surface/sidebar-rows';

/* What the stores know of agents on every linked machine, whichever project they are in. */
export function useAgentStores() {
    return {
        sessions: useSessions((state) => state.byKey),
        chats: useChats((state) => state.activityByKey),
        drafts: useDrafts((state) => state.ids),
        warnings: useProcessWarnings((state) => state.byEndpoint),
        unseen: useAttention((state) => state.unseen),
        tasks: useTasks((state) => state.byEndpoint),
        snoozes: useSnoozes((state) => state.byKey),
        activities: useNodeActivity((state) => state.byKey),
        waitingSince: useWaitingSince((state) => state.byKey),
        cardWaits: useCardWaits()
    };
}

export type AgentStores = ReturnType<typeof useAgentStores>;

/* What a live project and the summary of another one each read in their own way. */
interface AgentState {
    status: AgentStatus | null;
    stop: NodeStop | null;
    work: AgentWork | null;
}

/*
 * The one row of an agent, whether its project is on screen or not. `endpointId` is the machine of the project and
 * `machine` the one the node runs on, which reports on it.
 */
export function agentNode(
    node: StatusOf & Pick<SidebarNode, 'title' | 'titleSource' | 'provider'>,
    { status, stop, work }: AgentState,
    { sessions, chats, drafts, warnings, unseen, tasks, snoozes, activities, waitingSince, cardWaits }: AgentStores,
    endpointId: string,
    machine = endpointId
): SidebarNode {
    const alerts = (warnings[machine] ?? []).filter((alert) => alert.nodeId === node.id);

    return {
        id: node.id,
        title: node.title,
        titleSource: node.titleSource,
        kind: node.kind,
        provider: node.provider,
        endpointId: machine,
        status,
        stop,
        work,
        wait: waitDetailsOf(node, sessions, chats, waitingSince, endpointId, cardWaits),
        childWait: childWaitOf(node.id, tasks[machine], sessions, chats, machine),
        draft: (node.kind === 'chat' || node.kind === 'design') && drafts.includes(node.id),
        alert: alerts.length > 0,
        silentSince: alerts.find((alert) => alert.kind === 'silent')?.since ?? null,
        // Work it left running wakes it again, so it has not finished. What a machine holds unread may also be a wait, and the row says that itself.
        finished: work === null && status !== 'needs-you' && isUnseen(unseen, machine, node.id),
        task: childTask(tasks[machine], node.id),
        snoozedUntil: snoozeOf(snoozes, machine, node.id),
        activity: activityOf(activities, machine, node.id)
    };
}
