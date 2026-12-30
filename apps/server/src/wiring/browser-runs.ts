import { BrowserRuns } from '../browser-runs/browser-runs.ts';
import type { EndpointIdentity } from '../endpoint-id.ts';
import type { AgentStores, AgentsBundle } from './agents.ts';
import type { DaemonBundles } from './bundles.ts';
import { cardPorts } from './card-ports.ts';
import type { Later } from './later.ts';
import type { ProjectsBundle } from './projects.ts';
import type { DaemonSeams } from './seams.ts';

interface BrowserRunsInput {
    home: string;
    identity: EndpointIdentity;
    stores: AgentStores;
    agents: AgentsBundle;
    projects: ProjectsBundle['store'];
    deniedPorts(): readonly number[];
    seams: Pick<DaemonSeams, 'browserRuns' | 'clock'>;
    later: Later<Pick<DaemonBundles, 'agentHost'>>;
}

/* The headless browsers agents start for their own work. */
export function wireBrowserRuns({ home, identity, stores, agents, projects, deniedPorts, seams, later }: BrowserRunsInput): BrowserRuns {
    const runs = new BrowserRuns({
        home,
        seam: seams.browserRuns,
        clock: seams.clock,
        enabled: () => identity.settings().agentsUseBrowsers,
        deniedPorts,
        modeOf: (nodeId) => later.agentHost().starts.modeOf(nodeId),
        describe: async (nodeId) => {
            const place = projects.index.locate(nodeId);
            const project = place === null ? undefined : (await projects.known()).find((known) => known.projectId === place.projectId);
            return { nodeTitle: projects.index.titleFor(nodeId), projectId: place?.projectId ?? null, projectName: project?.name ?? null };
        },
        chats: cardPorts(() => agents).chats
    });
    runs.follow(stores.lifecycle);
    return runs;
}
