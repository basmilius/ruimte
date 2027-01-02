import i18next from 'i18next';
import { placeProject } from '@/project/sidebar-navigation';
import { openInNewWindow } from '@/project/windows';
import { artifactTabKey } from '@/state/files';
import { openArtifact } from '@/state/open-artifact';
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
    const place = useProject.getState().current === null ? await placeProject(endpointId, projectId) : 'here';

    if (place === 'failed') {
        useToasts.getState().show({ kind: 'error', title: i18next.t('output:open.projectFailed') });
    }

    if (place === 'elsewhere') {
        // That window is on the machine of the artifact, so its key names no other one.
        openInNewWindow(endpointId, projectId, { viewId: artifactTabKey(artifactId) });
    }

    if (place !== 'here') {
        return;
    }

    openArtifact(artifactId, title, versionId, machineId);
}
