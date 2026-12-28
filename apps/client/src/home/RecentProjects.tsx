import { Button, ContextMenu, Icon } from '@adecore/ui';
import { isRecentProject } from '@ruimte/contracts';
import clsx from 'clsx';
import { FolderOpen, RotateCw } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { openableRows, recentProjects, type ProjectMenuRow } from '@/clients/project/list';
import { openProject } from '@/project/open';
import { openProjectAction, openProjectClickAction } from '@/project/open-actions';
import { ProjectPlaceActions } from '@/project/ProjectActions';
import { ProjectGlyph } from '@/project/ProjectGlyph';
import { useEndpointLabel, useEndpoints } from '@/state/endpoints';
import { useProjectList } from '@/state/project-list';
import { useServers } from '@/state/server';
import { useOpenEndpoints } from '@/transport/status';
import { useWindow, type BootFailure } from '@/workspace/window';
import { FoldingSection } from './FoldingSection';

const SHOWN_ROWS = 8;
const ROW = 'flex min-h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-sm';

/* A project to go back to. A row of a machine that is not connected is what that machine last answered, so it says so. */
function RecentRow({ row, showMachine }: { row: ProjectMenuRow; showMachine: boolean }) {
    const { t } = useTranslation(['shell', 'common']);
    const { summary } = row;
    const platform = useServers((state) => state.byEndpoint[row.endpointId]?.platform ?? null);
    const where = [
        showMachine ? row.machineLabel : null,
        row.connected ? null : t('start.notConnected'),
        isRecentProject(summary) ? t('start.closed') : null
    ].filter((part) => part !== null);

    return (
        <ContextMenu.Root>
            <ContextMenu.Trigger
                render={<button type="button" />}
                className={clsx(ROW, 'hover:bg-surface-hover')}
                onClick={(event) => openProjectClickAction(event, row.endpointId, summary.projectId)}
            >
                <ProjectGlyph projectId={summary.projectId} endpointId={row.endpointId} icon={summary.icon} color={summary.color} size={14} />
                <span className={clsx('min-w-0 truncate', !row.connected && 'text-text-muted')}>{summary.name}</span>
                <span className="grow" />
                <span className="min-w-0 truncate text-xs text-text-faint">{where.join(' · ')}</span>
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
        <div className={clsx(ROW, 'py-1.5')}>
            {row ? (
                <ProjectGlyph projectId={row.summary.projectId} endpointId={row.endpointId} icon={row.summary.icon} color={row.summary.color} size={14} />
            ) : (
                <span className="size-3.5 shrink-0 rounded-sm bg-text-faint" />
            )}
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

export function RecentProjects() {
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
    const showMachine = new Set(rows.map((row) => row.endpointId)).size > 1;
    const shown = all ? rows : rows.slice(0, SHOWN_ROWS);

    if (failure === null && rows.length === 0) {
        return null;
    }

    return (
        <FoldingSection id="recent" label={t('own.recent')}>
            {failure !== null && <FailedRow failure={failure} row={failed} />}
            {shown.map((row) => (
                <RecentRow key={`${row.endpointId}:${row.summary.projectId}`} row={row} showMachine={showMachine} />
            ))}
            {shown.length < rows.length && (
                <Button className="h-8 w-full justify-start px-2 text-text-muted" onClick={() => setAll(true)}>
                    {t('own.allProjects')}
                </Button>
            )}
        </FoldingSection>
    );
}
