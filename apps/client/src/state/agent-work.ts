import type { ChatState, ChatStatuses } from '@adecore/agents-react/state';
import { chatActivity } from '@ruimte/contracts';
import { openChildTasks, taskHeld } from '@/state/delegation';
import { endpointKey, endpointOfNode } from '@/state/keys';
import type { SessionState, SessionsByKey, StatusOf } from '@/state/sessions';
import type { TasksById } from '@/state/tasks';

/*
 * Whether a session has an agent in the middle of a turn. Not `nodeStatus`, which calls every attached
 * terminal running. Only a `live` agent counts, since a record left by a CLI that went down with its
 * shell keeps whatever status it had. `needs-you` is a person's turn, not work.
 */
export function sessionWorking(session: SessionState | undefined): boolean {
    return session?.agent?.live === true && session.agent.status === 'running';
}

/* The same question of a chat, which carries the status on its thread rather than on a session. */
export function chatWorking(chat: Pick<ChatState, 'info'> | undefined): boolean {
    return chat !== undefined && chatActivity(chat.info) === 'working';
}

/*
 * What goes on for a chat between turns: subagents or a workflow of its CLI, or a child agent whose task is
 * still open, and below that a command or monitor left running. Waiting on a person outranks it.
 */
function chatWaitsOnWork(chat: Pick<ChatState, 'info'> | undefined, children: { open: number; held: number }): AgentWork | null {
    if (chat?.info.status !== 'idle') {
        return null;
    }

    const activity = chatActivity(chat.info);

    if (activity === 'delegating' || children.open > children.held) {
        return 'delegating';
    }

    if (activity === 'background') {
        return 'background';
    }

    return children.held > 0 ? 'held' : null;
}

/*
 * A turn of the node's own agent, agents it left working (drawn in gray), or only commands and monitors
 * it left running, which a node marks with their own icon since no agent works on them. `held` is a node
 * whose child agents all wait on a person or on a limit: it has not finished, and nothing runs for it either.
 */
export type AgentWork = 'turn' | 'delegating' | 'background' | 'held';

/*
 * What the agent in this node is working on, if anything. Only a terminal and a chat can say,
 * since everything else on a canvas carries a status no CLI ever reported. `tasks` are those of the
 * node's machine; without them a child agent it delegated to does not count.
 */
export function nodeWork(node: StatusOf, sessions: SessionsByKey, chats: ChatStatuses, endpointId: string, tasks?: TasksById): AgentWork | null {
    const machine = endpointOfNode(node, endpointId);
    if (node.kind === 'terminal') {
        return sessionWorking(sessions[endpointKey(machine, node.id)]) ? 'turn' : null;
    }
    // A design node works as the chat under its own id; its later chats count as chats of their own.
    if (node.kind !== 'chat' && node.kind !== 'design') {
        return null;
    }
    const chat = chats[endpointKey(machine, node.id)];
    if (chatWorking(chat)) {
        return 'turn';
    }

    const open = openChildTasks(tasks, node.id);
    const held = open.filter((task) => taskHeld(task, tasks, sessions, chats, machine));

    return chatWaitsOnWork(chat, { open: open.length, held: held.length });
}

export function nodeWorking(node: StatusOf, sessions: SessionsByKey, chats: ChatStatuses, endpointId: string): boolean {
    return nodeWork(node, sessions, chats, endpointId) !== null;
}
