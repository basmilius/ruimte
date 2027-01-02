import type { Area } from '../area.ts';
import type { MachineHome } from '../disk/machine-home.ts';
import type { Dispatcher } from '../dispatcher.ts';
import type { CommitOrigins } from '../provenance/commit-origins.ts';
import type { ProvenanceService } from '../provenance/provenance-service.ts';

interface ProvenanceDeps {
    provenance: ProvenanceService;
    origins: Pick<CommitOrigins, 'subscribe' | 'read'>;
    machineHome: Pick<MachineHome, 'refuse'>;
}

/* The records are the daemon's own and a client only reads them or sets a review state, so a path gets the same checks a file request does. */
export function provenanceArea(deps: ProvenanceDeps): Area {
    return { name: 'provenance', sources: [deps.provenance, deps.origins], handlers: (dispatcher) => registerRequests(dispatcher, deps) };
}

function registerRequests(dispatcher: Dispatcher, { provenance, origins, machineHome }: ProvenanceDeps): void {
    dispatcher.register('provenance.read', async (payload) => {
        await machineHome.refuse(payload.path);
        return provenance.read(payload.projectId, payload.path);
    });

    dispatcher.register('provenance.files', async (payload) => {
        await Promise.all(payload.paths.map((path) => machineHome.refuse(path)));

        return { files: await provenance.files(payload.projectId, payload.paths) };
    });

    dispatcher.register('provenance.commits', async (payload) => {
        await machineHome.refuse(payload.cwd);

        return { commits: await origins.read(payload.cwd, payload.hashes) };
    });

    dispatcher.register('provenance.review', async (payload) => {
        await machineHome.refuse(payload.path);
        return { updated: await provenance.review(payload.projectId, payload.path, payload.runIds, payload.state) };
    });
}
