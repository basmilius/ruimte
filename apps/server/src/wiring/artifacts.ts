import { join } from 'node:path';
import type { ArtifactProvenance } from '@ruimte/contracts';
import { pinnedVersionsOf } from '../artifacts/artifact-cleanup.ts';
import { agentProvenance } from '../artifacts/artifact-provenance.ts';
import { ArtifactStore } from '../artifacts/artifact-store.ts';
import { Artifacts } from '../artifacts/artifacts.ts';
import type { MachineHome } from '../disk/machine-home.ts';
import { artifactReference, type Reference } from '../projects/references.ts';
import type { AgentStores, AgentsBundle } from './agents.ts';
import type { DaemonBundles } from './bundles.ts';
import type { Later } from './later.ts';
import type { ProjectsBundle } from './projects.ts';

/* Output on this machine: the store under `$RUIMTE_HOME/artifacts` and what a person and an agent do with it. */
export interface ArtifactsBundle {
    store: ArtifactStore;
    artifacts: Artifacts;
    /* What a `#` to an artifact stands for in a chat's own project; null for the id of anything else. */
    reference(chatId: string, id: string): Reference | null;
}

interface ArtifactsInput {
    home: string;
    machineId: string;
    machineHome: MachineHome;
    stores: AgentStores;
    agents: AgentsBundle;
    projects: ProjectsBundle;
    later: Later<Pick<DaemonBundles, 'routines'>>;
}

export async function wireArtifacts(input: ArtifactsInput): Promise<ArtifactsBundle> {
    const { home, machineId, stores, agents } = input;
    const { chats, chatManager } = agents;
    const projects = input.projects.store;
    const store = new ArtifactStore({ root: join(home, 'artifacts') });
    // Before a client or an agent can ask, so a save a stop cut short is gone or whole by then.
    await store.load();
    // From the daemon's own records of the caller only: an agent never states where its work came from.
    const provenanceOf = async (caller: string): Promise<ArtifactProvenance> => {
        const chat = chats.get(caller);
        const isChat = chat !== undefined || (await chats.hasStored(caller));
        const taskId = stores.tasks.openFor(caller)?.id;
        // A routine's run is named from the daemon's own record of the chat, never from the call.
        const routine = input.later.routines().routines.provenanceOf(caller) ?? null;
        const provenance = agentProvenance({
            machineId,
            caller,
            isChat,
            ...(chat === undefined ? {} : { chat: chat.info }),
            ...(taskId === undefined ? {} : { taskId })
        });
        return routine === null ? provenance : { ...provenance, maker: 'routine', ...routine };
    };
    const artifacts = new Artifacts({
        store,
        home,
        machineId,
        projects: {
            known: () => projects.known(),
            projectOf: (id) => projects.locate(id)?.projectId ?? null,
            placing: (chatId) => projects.index.projectsPlacing(chatId)
        },
        chats: { findAttachment: (chatId, id) => chatManager.findAttachment(chatId, id), hasStored: (chatId) => chats.hasStored(chatId) },
        machineHome: input.machineHome,
        provenanceOf,
        pinned: () => pinnedVersionsOf(projects.index.pinnedArtifactVersions())
    });
    return {
        store,
        artifacts,
        reference: (chatId, id) => artifactReference(id, projects.locate(chatId)?.projectId ?? null, (artifactId) => store.get(artifactId))
    };
}
