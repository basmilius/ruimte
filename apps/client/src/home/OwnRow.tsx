import { Button, ContextMenu, Icon, Tooltip } from '@adecore/ui';
import clsx from 'clsx';
import { AppWindow, CalendarClock, FolderOpen } from 'lucide-react';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { ElapsedTime } from '@/attention/WaitLabel';
import { ProjectGlyph } from '@/project/ProjectGlyph';
import { ViewGlyph } from '@/project/ViewGlyph';
import { canOpenWindows, wantsNewWindow } from '@/project/windows';
import { AgentMarks, ICON_SLOT } from '@/sidebar/AgentRow';
import { describedByAlerts } from '@/surface/sidebar-rows';
import type { HomeRow } from './own-rows';
import { ROW } from './row-style';
import { openRow, openRowInNewWindow, placeOf, targetOf } from './row-target';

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
                ) : view.kind === 'canvas' && node.design === true ? (
                    <ViewGlyph id={node.id} kind="design" />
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

/* The ways to open what a row stands for, in its context menu. */
export function OpenRowItems({ row }: { row: HomeRow }) {
    const { t } = useTranslation(['shell', 'common']);

    return (
        <>
            <ContextMenu.Item onClick={() => openRow(row)}>
                <Icon icon={FolderOpen} size={14} /> {t('common:action.open')}
            </ContextMenu.Item>
            {canOpenWindows() && (
                <ContextMenu.Item onClick={() => openRowInNewWindow(row)}>
                    <Icon icon={AppWindow} size={14} /> {t('projectMenu.openInNewWindow')}
                </ContextMenu.Item>
            )}
        </>
    );
}

export function OwnRow({ row, showMachine }: { row: HomeRow; showMachine: boolean }) {
    const alertsId = useId();
    const place = placeOf(row.project, showMachine);
    const gone = targetOf(row) === null;
    // No machine says when a turn began. Its last change for a person is that moment, until somebody opens the agent.
    const since = row.entry.group === 'working' ? (row.agent.node.activity ?? null) : row.finishedAt;
    const read = row.entry.group === 'finished' && row.agent.node.finished !== true;

    return (
        <ContextMenu.Root disabled={gone}>
            <Tooltip label={place}>
                <ContextMenu.Trigger
                    render={<Button className={ROW} disabled={gone} />}
                    aria-describedby={describedByAlerts(row.agent.node, alertsId)}
                    onClick={(event) => (wantsNewWindow(event) ? openRowInNewWindow(row) : openRow(row))}
                >
                    <AgentName row={row} />
                    <span className="sr-only">{place}</span>
                    <span className="grow" />
                    <span className="flex shrink-0 items-center gap-2">
                        {since !== null && <ElapsedTime since={since} />}
                        <AgentMarks node={row.agent.node} endpointId={row.project.endpointId} alertsId={alertsId} timed={since === null} />
                        {/* The room of the mark it had, so the times stay in one column. */}
                        {read && <span aria-hidden className="size-3" />}
                    </span>
                </ContextMenu.Trigger>
            </Tooltip>
            <ContextMenu.Popup>
                <OpenRowItems row={row} />
            </ContextMenu.Popup>
        </ContextMenu.Root>
    );
}
