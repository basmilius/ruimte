import { openSidebarTarget } from '@/project/sidebar-navigation';
import type { SidebarTarget } from '@/surface/sidebar-target';
import type { HomeRow } from './own-rows';

/* Where a row opens: at what waits or works, or at the agent it stands under for a sub-agent no view shows. */
export function targetOf({ entry, agent, project }: HomeRow): SidebarTarget | null {
    if (entry.target !== null || agent.view === null) {
        return entry.target;
    }

    return { endpointId: project.endpointId, projectId: project.projectId, viewId: agent.view.id, nodeId: agent.node.id };
}

export function openRow(row: HomeRow): void {
    const target = targetOf(row);

    if (target !== null) {
        void openSidebarTarget(target);
    }
}

/* The project a row is from, which its icon says to those who know it, with its machine where there are several. */
export function placeOf(project: HomeRow['project'], showMachine: boolean): string {
    return showMachine ? `${project.summary.name} · ${project.machineLabel}` : project.summary.name;
}
