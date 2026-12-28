import { Button, Icon, Tooltip } from '@adecore/ui';
import clsx from 'clsx';
import { CalendarClock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ElapsedTime } from '@/attention/WaitLabel';
import { ProjectGlyph } from '@/project/ProjectGlyph';
import { ViewGlyph } from '@/project/ViewGlyph';
import { AgentMarks, ICON_SLOT } from '@/sidebar/AgentRow';
import type { HomeRow } from './own-rows';
import { ROW } from './row-style';
import { openRow, placeOf, targetOf } from './row-target';

/* The project's icon, the view's own and the name, with the canvas behind the name of a node. */
export function AgentName({ row: { project, agent } }: { row: HomeRow }) {
    const { t } = useTranslation('shell');
    const { node, view, ownView } = agent;
    const { summary } = project;

    return (
        <>
            <span className={ICON_SLOT}>
                <ProjectGlyph
                    projectId={summary.projectId}
                    endpointId={project.endpointId}
                    icon={summary.icon}
                    color={summary.color}
                    scratch={summary.scratch === true}
                    size={14}
                />
            </span>
            <span className={clsx(ICON_SLOT, 'text-text-muted')}>
                {view === null ? (
                    <Icon icon={CalendarClock} size={14} />
                ) : (
                    <ViewGlyph
                        id={view.id}
                        kind={view.kind}
                        icon={view.icon}
                        image={view.image}
                        projectId={summary.projectId}
                        endpointId={project.endpointId}
                        provider={view.provider}
                        path={view.path}
                    />
                )}
            </span>
            <span className="min-w-0 truncate">{node.title || t(`nodeKinds.${node.kind}`)}</span>
            {view?.kind === 'canvas' && !ownView && <span className="min-w-0 shrink truncate text-xs text-text-faint">{view.name}</span>}
        </>
    );
}

export function OwnRow({ row, showMachine }: { row: HomeRow; showMachine: boolean }) {
    const place = placeOf(row.project, showMachine);
    // No machine says when a turn began. Its last change for a person is that moment, until somebody opens the agent.
    const workingSince = row.entry.group === 'working' ? (row.agent.node.activity ?? null) : null;

    return (
        <Tooltip label={place}>
            <Button className={ROW} disabled={targetOf(row) === null} onClick={() => openRow(row)}>
                <AgentName row={row} />
                <span className="sr-only">{place}</span>
                <span className="grow" />
                <span className="flex shrink-0 items-center gap-2">
                    {workingSince !== null && <ElapsedTime since={workingSince} />}
                    <AgentMarks node={row.agent.node} endpointId={row.project.endpointId} timed={workingSince === null} />
                </span>
            </Button>
        </Tooltip>
    );
}
