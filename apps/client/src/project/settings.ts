import type { ProjectIconChoice, ProjectSummary } from '@ruimte/contracts';
import { useProjectList, type ProjectRow } from '@/state/project-list';
import { connectedTransport } from '@/workspace/reach';
import { projectIconAppearance } from '../clients/project/icon-appearance';

function remember(endpointId: string, summary: ProjectSummary): ProjectRow {
    useProjectList.getState().patchProject(endpointId, summary);
    return { endpointId, summary };
}

export async function setProjectIdentity(
    endpointId: string,
    projectId: string,
    identity: { name?: string; icon?: ProjectIconChoice | null; color?: string }
): Promise<ProjectRow> {
    const connected = await connectedTransport(endpointId);
    const { summary } = await connected.transport.request('project.setIdentity', { projectId, ...identity });
    return remember(connected.endpointId, summary);
}

/* Clears a picked icon first, so the image (or, with null, the folder's own icon) is what shows. */
async function setIconImage(endpointId: string, projectId: string, image: { mime: string; base64: string } | null): Promise<ProjectRow> {
    const connected = await connectedTransport(endpointId);
    const cleared = await connected.transport.request('project.setIdentity', { projectId, icon: null });
    remember(connected.endpointId, cleared.summary);
    const { summary } = await connected.transport.request('project.setIcon', { projectId, image });
    remember(connected.endpointId, summary);
    const { color } = await projectIconAppearance(connected.transport, summary);
    if (color !== null && color !== summary.color) {
        const updated = await connected.transport.request('project.setIdentity', { projectId, color });
        return remember(connected.endpointId, updated.summary);
    }
    return remember(connected.endpointId, summary);
}

export function uploadProjectIcon(endpointId: string, projectId: string, mime: string, base64: string): Promise<ProjectRow> {
    return setIconImage(endpointId, projectId, { mime, base64 });
}

export function setProjectFolderIcon(endpointId: string, projectId: string): Promise<ProjectRow> {
    return setIconImage(endpointId, projectId, null);
}
