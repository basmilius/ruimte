import i18next from 'i18next';
import { openArtifact } from '@/output/open';
import { showSidebarProject } from '@/project/sidebar-navigation';
import { useProject } from '@/state/project';
import { useToasts } from '@/state/toasts';

interface OutputPlace {
    endpointId: string;
    /* The project the artifact was made in. */
    projectId: string;
    /* As in `openArtifact`. */
    machineId?: string;
}

/* Opens an artifact in the project of this window, or on Home, where there is none, in its own project. */
export async function openArtifactFrom(
    { endpointId, projectId, machineId }: OutputPlace,
    artifactId: string,
    title: string,
    versionId: string | null = null
): Promise<void> {
    if (useProject.getState().current === null && !(await showSidebarProject(endpointId, projectId))) {
        useToasts.getState().show({ kind: 'error', title: i18next.t('output:open.projectFailed') });

        return;
    }

    openArtifact(artifactId, title, versionId, machineId);
}
