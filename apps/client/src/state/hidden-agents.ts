import { useChats, type ChatStatuses } from '@adecore/agents-react/state';
import type { AgentKind, ProjectView } from '@ruimte/contracts';
import { useShallow } from 'zustand/react/shallow';
import { shallow } from 'zustand/shallow';
import { currentEndpointId, useEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { useSessions, type SessionsByKey } from '@/state/sessions';
import { childTask, useTasks, type TasksById } from '@/state/tasks';
import { nodeRefsOfView, useViewNodes } from '@/state/view-nodes';

/*
 * An agent a chat opened that stands in no view of the project. The project file does not know it, so its title and
 * the chat it belongs to come from its task, and the rest from what the machine says of its chat or terminal.
 */
export interface HiddenAgent {
    id: string;
    kind: 'chat' | 'terminal';
    title: string;
    provider: AgentKind | null;
    /* Absent for a terminal, whose folder the machine does not say. */
    cwd?: string;
    /* The node that opened it. */
    openedBy: string;
    /* Whether its task is still open. */
    working: boolean;
    /* Whether a person can still write to it: a terminal has no draft, and an agent that was stopped with its opener is done. */
    takesWork: boolean;
}

/* The folder and the CLI of a chat or terminal as one text, so a hook settles while nothing of them changes; null for one the machine does not have. */
function runnerOf(endpointId: string, id: string, chats: ChatStatuses, sessions: SessionsByKey): string | null {
    const key = endpointKey(endpointId, id);
    const info = chats[key]?.info;

    if (info !== undefined) {
        return `chat\0${info.provider}\0${info.cwd}`;
    }

    return sessions[key] === undefined ? null : 'terminal\0\0';
}

function hiddenIds(tasks: TasksById | undefined, projectId: string | null, placed: readonly string[]): string[] {
    const shown = new Set(placed);
    const ids = Object.values(tasks ?? {})
        .filter((task) => task.projectId === projectId && task.machine === undefined && !shown.has(task.childId))
        .map((task) => task.childId);

    return [...new Set(ids)];
}

function agentsOf(ids: readonly string[], tasks: TasksById | undefined, runners: readonly (string | null)[]): HiddenAgent[] {
    return ids.flatMap((id, index) => {
        const task = childTask(tasks, id);
        const [kind, provider, cwd] = runners[index]?.split('\0') ?? [];

        if (task === null || cwd === undefined) {
            return [];
        }

        return [
            {
                id,
                kind: kind === 'chat' ? 'chat' : 'terminal',
                title: task.title,
                provider: provider === '' ? null : (provider as AgentKind),
                ...(cwd === '' ? {} : { cwd }),
                openedBy: task.parentId,
                working: task.status === 'open',
                takesWork: kind === 'chat' && task.status !== 'cancelled'
            }
        ];
    });
}

const NO_IDS: readonly string[] = [];

/* The id of every node and chat the project's views hold. */
export function placedIds(views: readonly ProjectView[]): string[] {
    return views.flatMap(nodeRefsOfView).map((node) => node.id);
}

/* The hidden agents of the project on screen, without one whose chat the machine no longer has. */
export function useHiddenAgents(enabled = true): HiddenAgent[] {
    const endpointId = useEndpointId();
    const projectId = useProject((state) => state.current?.projectId ?? null);
    const tasks = useTasks((state) => (enabled ? state.byEndpoint[endpointId] : undefined));
    const placed = useViewNodes((views) => (enabled ? placedIds(views) : NO_IDS), shallow);
    const ids = hiddenIds(tasks, projectId, placed);
    const chats = useChats(useShallow((state) => ids.map((id) => runnerOf(endpointId, id, state.activityByKey, {}))));
    const sessions = useSessions(useShallow((state) => ids.map((id) => runnerOf(endpointId, id, {}, state.byKey))));

    return agentsOf(
        ids,
        tasks,
        ids.map((_, index) => chats[index] ?? sessions[index] ?? null)
    );
}

/* `useHiddenAgents` outside a render, as it stands now. */
export function hiddenAgents(): HiddenAgent[] {
    const endpointId = currentEndpointId();
    const tasks = useTasks.getState().byEndpoint[endpointId];
    const ids = hiddenIds(tasks, useProject.getState().current?.projectId ?? null, placedIds(useDocument.getState().views));

    return agentsOf(
        ids,
        tasks,
        ids.map((id) => runnerOf(endpointId, id, useChats.getState().statusByKey, useSessions.getState().byKey))
    );
}

/*
 * Where a person writes to a chat: the chat itself, and for a hidden agent that takes no more work the chat that
 * opened it, or the first one above that does.
 */
export function chatWrittenTo(chatId: string, hidden: readonly HiddenAgent[]): string {
    const agent = hidden.find((candidate) => candidate.id === chatId);

    if (agent === undefined || agent.takesWork) {
        return chatId;
    }

    // Without the agent itself, so a chain that comes back to it ends.
    return chatWrittenTo(
        agent.openedBy,
        hidden.filter((candidate) => candidate !== agent)
    );
}
