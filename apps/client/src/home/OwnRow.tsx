import { Button, Tooltip } from '@adecore/ui';
import clsx from 'clsx';
import { CalendarClock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ProjectGlyph } from '@/project/ProjectGlyph';
import { ViewGlyph } from '@/project/ViewGlyph';
import { AgentMarks, ICON_SLOT } from '@/sidebar/AgentRow';
import type { HomeRow } from './own-rows';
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
                    <CalendarClock size={14} aria-hidden />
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

    return (
        <Tooltip label={place}>
            <Button className="h-8 w-full justify-start gap-2 px-2 text-left font-normal" disabled={targetOf(row) === null} onClick={() => openRow(row)}>
                <AgentName row={row} />
                <span className="sr-only">{place}</span>
                <span className="grow" />
                <span className="flex shrink-0 items-center gap-2">
                    <AgentMarks node={row.agent.node} endpointId={row.project.endpointId} timed />
                </span>
            </Button>
        </Tooltip>
    );
}
