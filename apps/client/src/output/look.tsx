import { Icon } from '@adecore/ui';
import { kindIcon } from '@/output/kinds';
import { ProjectGlyph } from '@/project/ProjectGlyph';
import { useProjectList } from '@/state/project-list';

export function KindTile({ kind }: { kind: string }) {
    return (
        <span
            aria-hidden="true"
            className="grid size-8 shrink-0 place-items-center rounded-md bg-surface-sunken text-text-muted dark:bg-field dark:inset-ring dark:inset-ring-field-border"
        >
            <Icon icon={kindIcon(kind)} size={16} />
        </span>
    );
}

/* The project's own mark, for a row of Output that may come from any project on the machine. */
export function OutputProjectGlyph({ endpointId, projectId, size = 14 }: { endpointId: string; projectId: string; size?: number }) {
    const summary = useProjectList((s) => s.projects.find((row) => row.endpointId === endpointId && row.summary.projectId === projectId)?.summary);
    if (summary === undefined) {
        return null;
    }
    return (
        <ProjectGlyph projectId={projectId} endpointId={endpointId} icon={summary.icon} color={summary.color} size={size} scratch={summary.scratch === true} />
    );
}
