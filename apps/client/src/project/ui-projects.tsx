import type { UiProject } from '@adecore/agents-react';
import { ProjectGlyph } from '@/project/ProjectGlyph';
import { showSidebarProject } from '@/project/sidebar-navigation';
import { useProjectList } from '@/state/project-list';
import { fireAndForget } from '@/transport-api/transport';

/* The projects of a machine as a UI block shows them, by id; null for one this client does not know. */
export function useUiProjects(endpointId: string): (id: string) => UiProject | null {
    const projects = useProjectList((state) => state.projects);

    return (id) => {
        const summary = projects.find((row) => row.endpointId === endpointId && row.summary.projectId === id)?.summary;

        if (summary === undefined) {
            return null;
        }

        const { name, color, icon, scratch = false } = summary;

        return {
            name,
            color,
            mark: <ProjectGlyph projectId={id} endpointId={endpointId} icon={icon} color={color} scratch={scratch} size={14} />,
            // Chats is no project a window shows.
            ...(scratch ? {} : { open: () => fireAndForget('project.open', showSidebarProject(endpointId, id)) })
        };
    };
}
