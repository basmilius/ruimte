import { openSidebarTarget } from '@/project/sidebar-navigation';
import { openInNewWindow } from '@/project/windows';
import type { SidebarTarget } from '@/surface/sidebar-target';
import type { HomeRow } from './own-rows';

/* Where a row opens: at what waits or works, or at the agent it stands under for a sub-agent no view shows. */
export function targetOf({ entry, agent, project, ofHome }: HomeRow): SidebarTarget | null {
    if (ofHome === true) {
        return null;
    }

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

/* The project of a row in a window of its own, at the view of the row. A window that has the project already comes to the front with it. */
export function openRowInNewWindow(row: HomeRow): void {
    const target = targetOf(row);

    if (target !== null) {
        // A run stands in Routines, which no address of a window names.
        openInNewWindow(target.endpointId, target.projectId, { viewId: target.run === undefined ? target.viewId : undefined });
    }
}

/* The project a row is from, which its icon says to those who know it, with its machine where there are several. */
export function placeOf(project: HomeRow['project'], showMachine: boolean): string {
    return showMachine ? `${project.summary.name} · ${project.machineLabel}` : project.summary.name;
}
