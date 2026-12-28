import { statusWordOf } from '@adecore/agents-react/chat';
import type { ChatStatuses } from '@adecore/agents-react/state';
import { taskIdOfRow, type ProjectViewKind } from '@ruimte/contracts';
import { childWaitOf, taskWait } from '@/state/delegation';
import { endpointKey } from '@/state/keys';
import type { SessionsByKey } from '@/state/sessions';
import type { TasksById } from '@/state/tasks';
import type { SidebarSubagent, SidebarView } from '@/surface/sidebar-rows';

type Subagents = NonNullable<ChatStatuses[string]['info']['subagents']>;

interface SubagentSources {
    chats: ChatStatuses;
    sessions: SessionsByKey;
    /* The tasks of the chat's machine. */
    tasks: TasksById | undefined;
    endpointId: string;
    foldedChats: readonly string[];
}

/* What the list shows under a chat, from what its machine says of the chat itself, so a chat nobody has open lists them too. */
export function subagentsUnder(view: { id: string; kind: ProjectViewKind }, sources: SubagentSources): Pick<SidebarView, 'subagents' | 'subagentsFolded'> {
    const key = endpointKey(sources.endpointId, view.id);
    const subagents = view.kind === 'chat' ? (sources.chats[key]?.info.subagents ?? []) : [];

    if (subagents.length === 0) {
        return {};
    }

    return { subagents: subagentRows(subagents, sources), subagentsFolded: sources.foldedChats.includes(key) };
}

/* One level: an agent a sub-agent started has no row, but keeps the row above it at work. */
function subagentRows(subagents: Subagents, { chats, sessions, tasks, endpointId }: SubagentSources): SidebarSubagent[] {
    const calls = new Set(subagents.map((subagent) => subagent.toolUseId));

    return subagents
        .filter((subagent) => subagent.parentToolUseId === undefined || !calls.has(subagent.parentToolUseId))
        .map((subagent) => {
            const taskId = taskIdOfRow(subagent);
            const task = taskId === null ? null : (tasks?.[taskId] ?? null);

            return {
                toolUseId: subagent.toolUseId,
                title: subagent.title,
                word: subagent.status !== 'running' && worksBelow(subagent.toolUseId, subagents) ? 'running' : statusWordOf(subagent, task),
                wait:
                    task?.status === 'open'
                        ? (taskWait(task, sessions, chats, endpointId) ?? childWaitOf(task.childId, tasks, sessions, chats, endpointId))
                        : null
            };
        });
}

function worksBelow(toolUseId: string, subagents: Subagents): boolean {
    return subagents.some((subagent) => subagent.parentToolUseId === toolUseId && (subagent.status === 'running' || worksBelow(subagent.toolUseId, subagents)));
}
