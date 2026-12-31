import { menuProjects, openableRows, type ProjectMenuRow } from '@/clients/project/list';
import type { Endpoint } from '@/state/endpoints';
import type { ProjectRow } from '@/state/project-list';
import type { ConnectionState } from '@/transport';
import { machineAnswers } from '@/transport/features';

/* Whether a machine can take a new routine now: one whose link only dropped for a moment cannot either. */
export function takesRoutines(link: ConnectionState | undefined): boolean {
    return link?.status === 'open' && machineAnswers(link, 'routine.list');
}

/* The project a new routine starts from where no project is open: of these machines, the one a person opened last. */
export function lastOpenedProject(projects: ProjectRow[], endpoints: Endpoint[], endpointIds: readonly string[]): ProjectMenuRow | null {
    const { open } = menuProjects(projects, endpoints, endpointIds);

    return openableRows(open).find((row) => endpointIds.includes(row.endpointId)) ?? null;
}
