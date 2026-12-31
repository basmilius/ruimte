import { useChats } from '@adecore/agents-react/state';
import { chatNameOf, isRecentProject } from '@ruimte/contracts';
import { placeProject } from '@/project/sidebar-navigation';
import { revealNode } from '@/project/views';
import { openInNewWindow } from '@/project/windows';
import { sidebarWaitingNodes } from '@/state/attention';
import { currentEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { waitKey, type HandedWait } from '@/state/handed-view';
import { endpointKey, splitKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { useSessions } from '@/state/sessions';
import { useSnoozes } from '@/state/snooze';
import { useTasks } from '@/state/tasks';
import { projectNodes } from '@/state/view-nodes';
import { compareSince, nextWaiting, projectWaiting, useWaitingSince, type Waiting } from '@/state/waiting';
import { bringPromptToFront } from '@/surface/canvas/prompt-stack';
import { sidebarMachineSnapshot } from '../project/sidebar-projects';
import { currentCardWaits } from './card-waits';

interface ProjectWait extends Waiting {
    endpointId: string;
    projectId: string;
    nodeId: string;
    title: string;
    /* The view the node is in, known for a project that is not on screen. */
    viewId?: string;
}

let visited: Waiting | null = null;
let navigating = false;

function waitId(endpointId: string, projectId: string, nodeId: string): string {
    return JSON.stringify([endpointId, projectId, nodeId]);
}

/* Another window went to this wait and showed it here, so the next press here goes on from it. */
export function visitWait(endpointId: string, projectId: string, { nodeId, since }: HandedWait): void {
    visited = { id: waitId(endpointId, projectId, nodeId), since };
}

function openProjectWaits(): ProjectWait[] {
    const current = useProject.getState().current;

    if (current === null) {
        return [];
    }

    const endpointId = currentEndpointId();
    const currentKey = endpointKey(endpointId, current.projectId);
    // Not the tabs of this window, since a project another window has is never one of them.
    const open = useProjectList
        .getState()
        .projects.filter(({ summary }) => !isRecentProject(summary))
        .map((row) => endpointKey(row.endpointId, row.summary.projectId));
    const nodes = projectNodes();
    const cardWaits = currentCardWaits();
    const live = projectWaiting(cardWaits);
    const snoozes = useSnoozes.getState().byKey;
    const delegated = { tasks: useTasks.getState().byEndpoint, sessions: useSessions.getState().byKey, chats: useChats.getState().statusByKey };
    const waits: ProjectWait[] = [];

    for (const key of [...new Set([...open, currentKey])]) {
        const project = splitKey(key);

        if (key === currentKey) {
            for (const entry of live) {
                waits.push({
                    id: waitId(endpointId, current.projectId, entry.id),
                    endpointId,
                    projectId: current.projectId,
                    nodeId: entry.id,
                    since: entry.since,
                    title: nodes.find((node) => node.id === entry.id)?.title ?? chatNameOf(useDocument.getState().views, entry.id) ?? current.name
                });
            }

            continue;
        }

        const snapshot = sidebarMachineSnapshot(project.endpointId);
        const background = snapshot?.projects.find((row) => row.summary.projectId === project.id);

        if (snapshot?.state !== 'ready' || !background?.views || !background.summary.available || background.summary.closedAt != null) {
            continue;
        }

        for (const node of sidebarWaitingNodes([...background.views, ...(background.drawn ?? [])], snapshot.statuses, delegated, project.endpointId, snoozes)) {
            const nodeKey = endpointKey(project.endpointId, node.id);
            const seen = node.kind === 'terminal' ? useWaitingSince.getState().byKey.get(nodeKey) : undefined;

            waits.push({
                id: waitId(project.endpointId, project.id, node.id),
                endpointId: project.endpointId,
                projectId: project.id,
                nodeId: node.id,
                viewId: node.viewId,
                since: Math.min(seen ?? snapshot.waitingSince[`${node.kind}:${node.id}`] ?? Infinity, cardWaits.get(nodeKey) ?? Infinity),
                title: `${background.summary.name} / ${node.title}`
            });
        }
    }

    return waits.sort((before, next) => compareSince(before.since, next.since));
}

/* The oldest wait across the open projects this window observes, also those in another window; a second press advances, while an in-flight switch consumes no new visit. */
export function revealNextWaiting(): boolean {
    if (navigating) {
        return true;
    }

    const target = nextWaiting(openProjectWaits(), visited);

    if (target === null) {
        return false;
    }

    const current = useProject.getState();

    if (current.currentEndpointId === target.endpointId && current.current?.projectId === target.projectId) {
        visited = target;
        revealNode(target.nodeId);
        bringPromptToFront(target.nodeId);

        return true;
    }

    navigating = true;
    visited = target;

    void placeProject(target.endpointId, target.projectId)
        .then((place) => {
            if (place === 'elsewhere') {
                openInNewWindow(target.endpointId, target.projectId, {
                    viewId: target.viewId === undefined ? undefined : waitKey({ viewId: target.viewId, nodeId: target.nodeId, since: target.since })
                });
            }

            if (place === 'here' && projectWaiting(currentCardWaits()).some((entry) => entry.id === target.nodeId)) {
                revealNode(target.nodeId);
                bringPromptToFront(target.nodeId);
            }
        })
        .finally(() => {
            navigating = false;
        });

    return true;
}

/* The next destination for the palette; background entries include their project name. */
export function nextWaitingTitle(): string | null {
    return navigating ? null : (nextWaiting(openProjectWaits(), visited)?.title ?? null);
}
