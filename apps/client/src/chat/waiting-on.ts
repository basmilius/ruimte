import { waitingOnLabel, waitingOnOf, type WaitingChild } from '@adecore/agents-react/chat';
import { useChats } from '@adecore/agents-react/state';
import { useNow } from '@adecore/ui';
import { usePlans } from '@/plan/plans';
import { useEndpointId } from '@/state/current-endpoint';
import { openChildTasks, taskWait } from '@/state/delegation';
import { endpointKey } from '@/state/keys';
import { useSessions, type SessionsByKey } from '@/state/sessions';
import { useTasks } from '@/state/tasks';

const NO_SESSIONS: SessionsByKey = {};

/*
 * The one line of what a chat waits on (`waitingOnOf`), from what this client already holds: its info,
 * the tasks it gave and their children's status, and its newest plan. Null for none, or for no chat.
 */
export function useWaitingOn(chatId: string | null, endpointId?: string): string | null {
    const scope = useEndpointId();
    const machine = endpointId || scope;
    const key = chatId === null ? null : endpointKey(machine, chatId);
    const background = useChats((s) => (key === null ? undefined : s.statusByKey[key]?.info.background));
    const delegating = useChats((s) => (key === null ? false : s.statusByKey[key]?.info.delegating === true));
    const queueHeld = useChats((s) => (key === null ? undefined : s.statusByKey[key]?.info.queueHeld));
    const tasks = useTasks((s) => s.byEndpoint[machine]);
    const children = chatId === null ? [] : openChildTasks(tasks, chatId);
    const sessions = useSessions((s) => (children.length === 0 ? NO_SESSIONS : s.byKey));
    // A count, so the status of a chat that is no child of this one draws nothing again.
    const needingYou = useChats((s) => children.filter((task) => taskWait(task, sessions, s.statusByKey, machine)?.kind === 'needs-you').length);
    const planStatus = usePlans((s) => (key === null ? undefined : s.byChat[key]?.[0]?.meta.status));

    // Which children need the person matters only by their number, which outranks every pause.
    const waitingChildren: WaitingChild[] = [
        ...Array.from({ length: needingYou }, () => ({ child: { status: 'needs-you' as const } })),
        ...children.flatMap((task) => (task.paused === undefined ? [] : [{ paused: task.paused }]))
    ];

    const waiting = waitingOnOf({ children: waitingChildren, background, delegating, planStatus, queueHeld });
    const now = useNow(1000, waiting?.kind === 'command');

    return waiting === null ? null : waitingOnLabel(waiting, now);
}
