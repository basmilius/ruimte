import { menuProjects, openableRows, type ProjectMenuRow } from '@/clients/project/list';
import type { Endpoint } from '@/state/endpoints';
import type { ProjectRow } from '@/state/project-list';

/* The project a new routine starts from where no project is open: of these machines, the one a person opened last. */
export function lastOpenedProject(projects: ProjectRow[], endpoints: Endpoint[], endpointIds: readonly string[]): ProjectMenuRow | null {
    const { open } = menuProjects(projects, endpoints, endpointIds);

    return openableRows(open).find((row) => endpointIds.includes(row.endpointId)) ?? null;
}
