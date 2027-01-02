import { createContext, useContext } from 'react';
import { useEndpoints } from '@/state/endpoints';
import { openArtifact } from '@/state/open-artifact';
import { useProject } from '@/state/project';

/* `versionId` null follows the newest version, as the Output view does; `shown` is the version the person clicked, `machineId` as in `openArtifact`. */
type OpenArtifact = (artifactId: string, title: string, versionId: string | null, shown: string, machineId?: string) => void;

/* A surface that shows Output itself, such as a routine's run, opens a version there rather than leaving for the Output view. */
export const ArtifactOpenerContext = createContext<OpenArtifact | null>(null);

// Not `openArtifact` itself, whose fourth parameter names a machine rather than the version clicked.
function openInOutput(artifactId: string, title: string, versionId: string | null, _shown: string, machineId?: string): void {
    openArtifact(artifactId, title, versionId, machineId);
}

export function useOpenArtifact(): OpenArtifact {
    return useContext(ArtifactOpenerContext) ?? openInOutput;
}

/* The machine to name when Output read from `endpointId` is opened, undefined for the machine of the window's project. */
export function useOutputMachineId(endpointId: string): string | undefined {
    const own = useProject((s) => s.currentEndpointId);
    const daemonId = useEndpoints((s) => s.endpoints.find((entry) => entry.id === endpointId)?.daemonId);

    return own === null || own === endpointId ? undefined : (daemonId ?? endpointId);
}
