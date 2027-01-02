import { assertOptions, OPEN_ARTIFACT_OPTIONS } from '@ruimte/contracts';
import type { ProjectCallHost } from '@/extensions/host/project/calls';
import { assertScope, callScope, currentProjectId } from '@/extensions/host/project/scope';
import { Refused } from '@/extensions/host/refused';
import { openArtifact } from '@/state/open-artifact';
import { machineAnswers } from '@/transport/features';
import type * as PublicClient from '../../../../../../packages/extension/client';

/* What of Output only a window has: a tab to open something in. */
export function artifactAreas({ settle }: ProjectCallHost): Pick<PublicClient.ClientArtifacts, 'open'> {
    return {
        open: ({ id: artifactId }, options) =>
            settle('artifacts.open', async () => {
                assertOptions('artifacts.open', options, OPEN_ARTIFACT_OPTIONS);

                const scope = callScope();
                const projectId = currentProjectId();
                // Taken before the machine is asked, as the id is.
                const version = options?.version?.id;

                if (!machineAnswers(scope.link.connection, 'artifact.list')) {
                    throw new Refused('unavailable', 'This machine keeps no Output');
                }

                // The list of the project, since Output holds what other projects made too.
                const { artifacts } = await scope.link.request('artifact.list', { projectId });
                const found = artifacts.find((artifact) => artifact.artifactId === artifactId);

                if (found === undefined) {
                    throw new Refused('not-found', `There is no artifact ${artifactId} in the Output of this project`);
                }

                if (version !== undefined && version !== found.latest.versionId) {
                    const { versions } = await scope.link.request('artifact.get', { artifactId });

                    if (!versions.some((each) => each.versionId === version)) {
                        throw new Refused('not-found', `${found.title} has no version ${version}`);
                    }
                }

                assertScope(scope);
                openArtifact(artifactId, found.title, version ?? null);
            })
    };
}
