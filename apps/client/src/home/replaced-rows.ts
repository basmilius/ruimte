import type { ComputerApproval, ProjectSummary } from '@ruimte/contracts';
import { agentNode, type AgentStores } from '@/sidebar/agent-node';
import { endpointKey } from '@/state/keys';
import { snoozeOf } from '@/state/snooze';
import { compareWaits } from '@/state/waiting';
import { waitOf, type SidebarNode, type SidebarView } from '@/surface/sidebar-rows';
import { askingChatOf } from './asking-chats';
import { heldTasks } from './held-tasks';
import type { HomeProject, HomeRow } from './own-rows';

export interface ReplacedChats {
    endpointId: string;
    machineLabel: string;
    /* The Chats project of that machine, where every chat of Home stands. */
    summary: ProjectSummary;
    /* The chats of this device there whose question no prompt box shows. */
    chatIds: readonly string[];
    approvals: readonly ComputerApproval[];
    /* What a chat is called whose CLI gave it no name. */
    untitled: string;
}

/*
 * The chats of Home that wait on a person where nothing else shows it: no project lists one, and the prompt box went on
 * to a later question or to another machine. They open nowhere, since Home keeps no conversations.
 */
export function replacedRows({ endpointId, machineLabel, summary, chatIds, approvals, untitled }: ReplacedChats, stores: AgentStores): HomeRow[] {
    const key = `home:${endpointId}`;
    const project: HomeProject = {
        key,
        endpointId,
        projectId: summary.projectId,
        place: null,
        project: { views: [], activeViewId: null, openViewIds: [] },
        summary,
        machineLabel
    };

    const nodeOf = (id: string, title: string): SidebarNode => {
        const info = stores.chats[endpointKey(endpointId, id)]?.info;
        const waits = info?.status === 'needs-you';
        const app = approvals.find((approval) => approval.nodeId === id);
        const node = agentNode(
            { id, kind: 'chat', title, provider: info?.provider ?? null },
            { status: waits ? 'needs-you' : null, stop: null, work: null },
            stores,
            endpointId
        );

        return waits || app === undefined ? node : { ...node, wait: { kind: 'approval', since: app.createdAt, ask: null } };
    };

    return chatIds.flatMap((chatId): HomeRow[] => {
        // A snoozed question makes room for the next one of the same chat.
        const isSnoozed = (id: string): boolean => snoozeOf(stores.snoozes, endpointId, id) !== null;
        const info = stores.chats[endpointKey(endpointId, chatId)]?.info;
        const asks = askingChatOf(endpointId, chatId, stores.chats, approvals, isSnoozed);
        const held = asks !== null || isSnoozed(chatId) ? [] : heldTasks(info);

        if (asks === null && held.length === 0) {
            return [];
        }

        const asking = asks ?? { chatId, subagent: null };
        const title = info?.suggestedTitle ?? untitled;
        const root = nodeOf(chatId, title);
        const node = asking.subagent === null ? root : nodeOf(asking.chatId, asking.subagent);

        const view: SidebarView = {
            id: chatId,
            name: title,
            kind: 'chat',
            icon: null,
            provider: root.provider,
            path: null,
            shared: false,
            nodes: [],
            self: root,
            hidden: true
        };

        return [
            {
                key: `${key}:${chatId}`,
                project,
                agent: { node: root, view, ownView: true },
                entry: { key: `${key}:${asking.chatId}`, projectKey: key, group: 'waiting', node, endpointId, place: null, target: null },
                asks: asking.subagent,
                finishedAt: null,
                ofHome: true,
                ...(asks === null ? { held } : {})
            }
        ];
    });
}

/* Everything that waits, in the order the attention queue keeps. */
export function byWait(rows: readonly HomeRow[]): HomeRow[] {
    return [...rows].sort((before, next) => compareWaits(waitOf(before.entry.node), waitOf(next.entry.node)));
}
