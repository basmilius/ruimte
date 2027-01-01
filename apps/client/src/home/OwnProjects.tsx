import { Button, ContextMenu, Icon } from '@adecore/ui';
import { isRecentProject } from '@ruimte/contracts';
import clsx from 'clsx';
import { FolderOpen, RotateCw } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { openableRows, recentProjects, type ProjectMenuRow } from '@/clients/project/list';
import { OtherMachine } from '@/machines/OtherMachine';
import { openProject } from '@/project/open';
import { openProjectAction, openProjectClickAction } from '@/project/open-actions';
import { ProjectPlaceActions } from '@/project/ProjectActions';
import { ProjectGlyph } from '@/project/ProjectGlyph';
import { ICON_SLOT } from '@/sidebar/AgentRow';
import { useEndpointLabel, useEndpoints } from '@/state/endpoints';
import { useProjectList } from '@/state/project-list';
import { useServers } from '@/state/server';
import { useEndpointConnection, useOpenEndpoints } from '@/transport/status';
import { useWindow, type BootFailure } from '@/workspace/window';
import { onFirstTry } from './first-try';
import { FoldingSection } from './FoldingSection';
import { ROW } from './row-style';

const SHOWN_ROWS = 8;

/* A project to go back to. A closed one has a gray icon, and says so only to a screen reader. A row of a machine that is not connected is what that machine last answered, so it says so once a first try failed. */
function ProjectRow({ row }: { row: ProjectMenuRow }) {
    const { t } = useTranslation(['shell', 'common']);
    const { summary } = row;
    const platform = useServers((state) => state.byEndpoint[row.endpointId]?.platform ?? null);
    const closed = isRecentProject(summary);
    const away = !onFirstTry(useEndpointConnection(row.endpointId)) && !row.connected;

    return (
        <ContextMenu.Root>
            <ContextMenu.Trigger render={<Button className={ROW} />} onClick={(event) => openProjectClickAction(event, row.endpointId, summary.projectId)}>
                <span className={ICON_SLOT}>
                    <ProjectGlyph
                        projectId={summary.projectId}
                        endpointId={row.endpointId}
                        icon={summary.icon}
                        color={summary.color}
                        size={14}
                        className={clsx(closed && 'opacity-50 grayscale')}
                    />
                </span>
                <span className="min-w-0 truncate">{summary.name}</span>
                {closed && <span className="sr-only">{t('start.closed')}</span>}
                <span className="grow" />
                {away && <span className="shrink-0 text-xs text-text-faint">{t('start.notConnected')}</span>}
                <OtherMachine endpointId={row.endpointId} />
            </ContextMenu.Trigger>
            <ContextMenu.Popup>
                <ContextMenu.Item onClick={() => openProjectAction(row.endpointId, summary.projectId)}>
                    <Icon icon={FolderOpen} size={14} /> {t('common:action.open')}
                </ContextMenu.Item>
                <ContextMenu.Separator />
                <ProjectPlaceActions row={row} platform={platform} current={false} />
            </ContextMenu.Popup>
        </ContextMenu.Root>
    );
}

/* The project a cold start could not open, on top with the reason. */
function FailedRow({ failure, row }: { failure: BootFailure; row: ProjectMenuRow | null }) {
    const { t } = useTranslation(['shell', 'common']);
    const machine = useEndpointLabel(failure.endpointId) ?? t('start.anotherMachine');

    return (
        <div className="flex min-h-8 w-full min-w-0 items-center gap-2 px-2 py-1.5 text-xs">
            <span className={ICON_SLOT}>
                {row ? (
                    <ProjectGlyph projectId={row.summary.projectId} endpointId={row.endpointId} icon={row.summary.icon} color={row.summary.color} size={14} />
                ) : (
                    <span className="size-3.5 rounded-sm bg-text-faint" />
                )}
            </span>
            <span className="flex min-w-0 grow flex-col">
                <span className="truncate text-text">{row?.summary.name ?? t('start.lastProject')}</span>
                <span className="text-xs text-status-error" role="alert">
                    {machine} · {failure.reason}
                </span>
            </span>
            <Button size="sm" variant="secondary" onClick={() => void openProject(failure.endpointId, failure.projectId)}>
                <Icon icon={RotateCw} size={12} /> {t('common:action.retry')}
            </Button>
        </div>
    );
}

/* The open projects, the last used first; the closed ones come after them once a person asks for all. */
export function OwnProjects() {
    const { t } = useTranslation(['home', 'shell']);
    const endpoints = useEndpoints((state) => state.endpoints);
    const projects = useProjectList((state) => state.projects);
    const connected = useOpenEndpoints();
    const failure = useWindow((state) => state.bootFailure);
    const [all, setAll] = useState(false);
    const recent = recentProjects(projects, endpoints, connected);
    const failed =
        failure === null ? null : (recent.find((row) => row.endpointId === failure.endpointId && row.summary.projectId === failure.projectId) ?? null);
    // The row that failed is already on top with its reason, and one nobody can open is left out.
    const rows = openableRows(recent.filter((row) => row !== failed));
    const open = rows.filter((row) => !isRecentProject(row.summary));
    const closed = rows.filter((row) => isRecentProject(row.summary));
    const some = open.slice(0, SHOWN_ROWS);
    const shown = all ? [...open, ...closed] : some;

    if (failure === null && rows.length === 0) {
        return null;
    }

    return (
        <FoldingSection id="recent" label={t('own.projects')}>
            {failure !== null && <FailedRow failure={failure} row={failed} />}
            {shown.map((row) => (
                <ProjectRow key={`${row.endpointId}:${row.summary.projectId}`} row={row} />
            ))}
            {rows.length > some.length && (
                <Button className="h-8 w-full justify-start px-2 text-text-muted" onClick={() => setAll(!all)}>
                    {t(all ? 'own.fewerProjects' : 'own.allProjects')}
                </Button>
            )}
        </FoldingSection>
    );
}
