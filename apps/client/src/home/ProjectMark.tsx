import { ProjectGlyph } from '@/project/ProjectGlyph';
import { useProjectList } from '@/state/project-list';

/* The icon of a project beside its name in a row; nothing for one this client does not know. */
export function ProjectMark({ endpointId, projectId }: { endpointId: string; projectId: string }) {
    const summary = useProjectList((state) => state.projects.find((row) => row.endpointId === endpointId && row.summary.projectId === projectId)?.summary);

    return summary === undefined ? null : (
        <ProjectGlyph projectId={projectId} endpointId={endpointId} icon={summary.icon} color={summary.color} scratch={summary.scratch === true} size={14} />
    );
}
