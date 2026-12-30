import type { ComputerApproval, HomeChat, ProjectSummary } from '@ruimte/contracts';
import { agentNode, type AgentStores } from '@/sidebar/agent-node';
import { endpointKey } from '@/state/keys';
import { snoozeOf } from '@/state/snooze';
import { compareWaits } from '@/state/waiting';
import { waitOf, type SidebarNode, type SidebarView } from '@/surface/sidebar-rows';
import { askingChatOf } from './asking-chats';
import type { HomeProject, HomeRow } from './own-rows';

export interface ReplacedChats {
    endpointId: string;
    machineLabel: string;
    /* The Chats project of that machine, where every chat of Home stands. */
    summary: ProjectSummary;
    /* The chats of this device a later question took the place of, while they still have something to do. */
    chats: readonly HomeChat[];
    approvals: readonly ComputerApproval[];
    /* What a chat is called whose CLI gave it no name. */
    untitled: string;
}

/*
 * The replaced chats that wait on a person, whose question nothing else shows: no project lists a chat of Home and
 * the prompt box went on to a later one. They open nowhere, since Home keeps no conversations.
 */
export function replacedRows({ endpointId, machineLabel, summary, chats, approvals, untitled }: ReplacedChats, stores: AgentStores): HomeRow[] {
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

    return chats.flatMap(({ chatId }): HomeRow[] => {
        // A snoozed question makes room for the next one of the same chat.
        const asking = askingChatOf(endpointId, chatId, stores.chats, approvals, (id) => snoozeOf(stores.snoozes, endpointId, id) !== null);

        if (asking === null) {
            return [];
        }

        const title = stores.chats[endpointKey(endpointId, chatId)]?.info.suggestedTitle ?? untitled;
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
                ofHome: true
            }
        ];
    });
}

/* Everything that waits, in the order the attention queue keeps. */
export function byWait(rows: readonly HomeRow[]): HomeRow[] {
    return [...rows].sort((before, next) => compareWaits(waitOf(before.entry.node), waitOf(next.entry.node)));
}
