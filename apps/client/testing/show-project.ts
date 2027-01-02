import type { ProjectSummary } from '@ruimte/contracts';
import { useProject } from '@/state/project';
import type { Workspace } from '@/workspace/connections';
import { useWindow } from '@/workspace/window';

/* The window as it stands on a project of this machine, or on the start screen for null; nothing is opened. */
export function showProject(projectId: string | null, scratch = false): void {
    if (projectId === null) {
        useWindow.setState({ content: { kind: 'start' } });
        useProject.setState({ current: null, currentEndpointId: null });
        return;
    }

    useWindow.setState({ content: { kind: 'workspace', workspace: {} as Workspace } });
    useProject.setState({ current: { projectId, name: projectId, ...(scratch ? { scratch } : {}) } as ProjectSummary, currentEndpointId: 'local' });
}
