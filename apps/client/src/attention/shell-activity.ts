import { useChats } from '@adecore/agents-react/state';
import type { AgentActivity, AgentActivityGroup, AgentActivityItem } from '@ruimte/desktop-bridge';
import { desktop } from '@/desktop/bridge';
import { watchSidebarMachine } from '@/project/sidebar-projects';
import { nodeWork, nodeWorking } from '@/state/agent-work';
import { attentionGroupsOf, useAttention } from '@/state/attention';
import { subscribeChatStatuses } from '@/state/chats';
import { waitsThroughChild } from '@/state/delegation';
import { endpointById } from '@/state/endpoints';
import { useHome } from '@/state/home';
import { endpointKey, splitKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { useSessions } from '@/state/sessions';
import { useSnoozes } from '@/state/snooze';
import { useTasks } from '@/state/tasks';
import { subscribeViewNodes } from '@/state/view-nodes';
import { compareSince } from '@/state/waiting';
import { auxWindowId } from '@/state/window-target';
import { watchPool } from '@/transport/pool-watch';
import { announcedNodes, type AnnouncedNode, type ProjectPlace } from './announced-nodes';
import { currentCardWaits } from './card-waits';

const GROUPS: readonly AgentActivityGroup[] = ['needs-you', 'unseen', 'working'];

function groupsByNode(nodes: readonly AnnouncedNode[]): Map<AnnouncedNode, AgentActivityGroup> {
    const sessions = useSessions.getState().byKey;
    const chats = useChats.getState().statusByKey;
    const tasks = useTasks.getState().byEndpoint;
    const snoozes = useSnoozes.getState().byKey;
    const { unseen } = useAttention.getState();
    const counted = new Set(nodes.map((node) => node.id));

    return new Map(
        nodes.flatMap((node): [AnnouncedNode, AgentActivityGroup][] => {
            const machine = splitKey(node.key).endpointId;
            const agent = { id: node.id, kind: node.kind };

            const groups = attentionGroupsOf({
                status: node.status,
                waits: node.status === 'needs-you' || waitsThroughChild(node.id, tasks[machine], sessions, chats, machine, counted),
                snoozed: snoozes[node.key] !== undefined,
                // On screen a terminal reads running for a shell at its prompt too, so only its agent says it works.
                working: nodeWorking(agent, sessions, chats, machine) || (!node.here && node.status === 'running'),
                unseen: unseen[node.key] === true && nodeWork(agent, sessions, chats, machine, tasks[machine]) === null,
                // How a turn ended makes no difference here, only whether somebody looked.
                stop: null
            });

            if (groups.includes('needsYou')) {
                return [[node, 'needs-you']];
            }

            if (groups.includes('working')) {
                return [[node, 'working']];
            }

            return groups.includes('finished') || groups.includes('failed') ? [[node, 'unseen']] : [];
        })
    );
}

function projectName(place: ProjectPlace | null): string {
    if (place === null) {
        return '';
    }

    const listed = useProjectList
        .getState()
        .projects.find(({ endpointId, summary }) => endpointId === place.endpointId && summary.projectId === place.projectId);

    return listed?.summary.name ?? useProject.getState().current?.name ?? '';
}

/*
 * What the shell hears of the agents in every open project and on Home, the ones a notification may be about.
 * The dock badge, the menu bar and the quit question read it.
 */
export function shellActivity(): AgentActivity {
    const cards = currentCardWaits();
    const groups = groupsByNode(announcedNodes());
    const sinceOf = ({ key, waitingSince }: AnnouncedNode): number => Math.min(waitingSince, cards.get(key) ?? Infinity);

    const items = GROUPS.flatMap((group) => {
        const members = [...groups].filter(([, own]) => own === group).map(([node]) => node);
        const ordered = group === 'needs-you' ? members.sort((before, next) => compareSince(sinceOf(before), sinceOf(next))) : members;

        return ordered.map(({ key, title, project }): AgentActivityItem => ({
            id: key,
            title,
            project: projectName(project),
            window: project === null ? null : endpointKey(project.endpointId, project.projectId),
            group
        }));
    });

    const working = items.filter((item) => item.group === 'working').length;

    return { working, attention: items.length - working, items };
}

/* Keeps the shell in step with the agents this window knows of. */
export function startShellActivity(): (() => void) | undefined {
    const tell = desktop()?.setAgentActivity;

    if (tell === undefined) {
        return;
    }

    let told = '';
    let queued = false;
    let stopped = false;

    // One change moves several stores in a row. No frame, since a hidden window gets none.
    const schedule = (): void => {
        if (queued) {
            return;
        }

        queued = true;

        queueMicrotask(() => {
            queued = false;

            if (stopped) {
                return;
            }

            const activity = shellActivity();
            const line = JSON.stringify(activity);

            if (line !== told) {
                told = line;
                tell(activity);
            }
        });
    };

    const stops = [
        useSessions.subscribe(schedule),
        subscribeChatStatuses(schedule),
        useAttention.subscribe(schedule),
        useSnoozes.subscribe(schedule),
        useTasks.subscribe(schedule),
        useHome.subscribe(schedule),
        useProject.subscribe(schedule),
        useProjectList.subscribe(schedule),
        subscribeViewNodes(schedule),
        watchPool((_link, endpointId) => {
            const endpoint = auxWindowId() === null ? endpointById(endpointId) : null;

            return { subscriptions: endpoint ? [watchSidebarMachine(endpoint, schedule, false)] : [] };
        })
    ];

    schedule();

    return () => {
        stopped = true;
        stops.forEach((stop) => stop());
    };
}
