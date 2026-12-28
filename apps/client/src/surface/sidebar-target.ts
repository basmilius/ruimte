import type { SubagentStep } from '@adecore/agents-react/chat';

export interface RoutineRunRef {
    projectId: string;
    routineId: string;
    runId: string;
}

export interface SidebarTarget {
    endpointId: string;
    projectId: string;
    viewId: string;
    nodeId?: string;
    /* The sub-agent of the chat in `viewId` whose conversation opens. */
    subagent?: SubagentStep;
    /* A run of a routine, which opens in Routines instead of a view. */
    run?: RoutineRunRef;
}

interface SidebarNavigation {
    open(endpointId: string, projectId: string): Promise<string>;
    current(): { endpointId: string | null; projectId: string | null };
    reveal(target: SidebarTarget): void;
    /* The project is in another window, which came to the front without knowing what a person asked for. */
    handOver(target: SidebarTarget): void;
}

export function sidebarNavigator(navigation: SidebarNavigation): (target: SidebarTarget) => Promise<void> {
    let serial = 0;
    return async (target) => {
        const attempt = ++serial;
        const before = navigation.current();
        const outcome = await navigation.open(target.endpointId, target.projectId);
        const current = navigation.current();
        if (attempt !== serial || outcome !== 'done') {
            return;
        }
        if (current.endpointId === target.endpointId && current.projectId === target.projectId) {
            navigation.reveal(target);
        } else if (current.endpointId === before.endpointId && current.projectId === before.projectId) {
            // A window that did not move was refused the project; one that did went on to yet another.
            navigation.handOver(target);
        }
    };
}
