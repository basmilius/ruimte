import { copyText, Icon, Menu } from '@adecore/ui';
import { isRecentProject } from '@ruimte/contracts';
import { AppWindow, Copy, CornerUpRight, ListX, Settings2, X } from 'lucide-react';
import { useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { forgetListedProjectLocally, type ProjectMenuRow } from '@/clients/project/list';
import { confirmDeletingUnsaved } from '@/project/leave-conflict';
import { deleteProject } from '@/project/open';
import { canOpenWindows, moveToNewWindow, openInNewWindow } from '@/project/windows';
import { fileManagerName } from '@/state/server';
import { revealFile } from '@/surface/reveal-file';
import { fireAndForget } from '@/transport-api/transport';
import { transportFor } from '@/transport/index';
import { unsavedWork } from '@/workspace/unsaved-work';

/* A menu is read once, when it opens. */
function neverChanges(): () => void {
    return () => undefined;
}

/* A machine that is not connected may be gone for good, so its row leaves this client's list alone. */
async function removeFromRecent(row: ProjectMenuRow): Promise<void> {
    if (!row.connected) {
        forgetListedProjectLocally(row.endpointId, row.summary.projectId);
        return;
    }

    const lost = unsavedWork(row.endpointId, row.summary.projectId);

    if (lost !== null && !(await confirmDeletingUnsaved(row.summary.name, lost.line))) {
        return;
    }

    await fireAndForget('project.delete', deleteProject(row.endpointId, row.summary.projectId, false, lost));
}

/* The folder of a project on the machine it sits on, which shows it in its own file manager. */
export function ProjectFolderActions({
    endpointId,
    folder,
    platform,
    connected
}: {
    endpointId: string;
    folder: string;
    platform: string | null;
    connected: boolean;
}) {
    const { t } = useTranslation('shell');

    return (
        <>
            <Menu.Item
                disabled={!connected}
                onClick={() => {
                    const transport = transportFor(endpointId);

                    if (transport !== null) {
                        revealFile(transport, folder);
                    }
                }}
            >
                <Icon icon={CornerUpRight} size={14} /> {t('projectMenu.openIn', { app: fileManagerName(platform) })}
            </Menu.Item>
            <Menu.Item onClick={() => copyText(folder)}>
                <Icon icon={Copy} size={14} /> {t('projectMenu.copyPath')}
            </Menu.Item>
        </>
    );
}

/*
 * Only the row goes; the folder and its files stay, so opening the folder again brings it back. Its menu leaves with
 * the row, and the list stays open for the next one, unless a question comes first, which the menus would lie over.
 */
function RemoveFromRecent({ row }: { row: ProjectMenuRow }) {
    const { t } = useTranslation('shell');
    const asks = useSyncExternalStore(neverChanges, () => row.connected && unsavedWork(row.endpointId, row.summary.projectId) !== null);

    return (
        <Menu.Item closeOnClick={asks} onClick={() => void removeFromRecent(row)}>
            <Icon icon={ListX} size={14} /> {t('projectMenu.removeFromRecent')}
        </Menu.Item>
    );
}

/*
 * What a row offers for its window and its folder; a recent project offers only these. The Chats
 * project names no folder a person reads, so it offers its window alone.
 */
export function ProjectPlaceActions({ row, platform, current }: { row: ProjectMenuRow; platform: string | null; current: boolean }) {
    const { t } = useTranslation('shell');
    const { summary } = row;
    const folder = summary.scratch === true ? null : summary.folder || null;

    return (
        <>
            {canOpenWindows() && (
                <Menu.Item
                    disabled={!current && !summary.available}
                    onClick={() => (current ? void moveToNewWindow() : openInNewWindow(row.endpointId, summary.projectId))}
                >
                    <Icon icon={AppWindow} size={14} /> {t(current ? 'projectMenu.moveToNewWindow' : 'projectMenu.openInNewWindow')}
                </Menu.Item>
            )}
            {folder !== null && <ProjectFolderActions endpointId={row.endpointId} folder={folder} platform={platform} connected={row.connected} />}
            {!current && isRecentProject(summary) && summary.scratch !== true && (
                <>
                    <Menu.Separator />
                    <RemoveFromRecent row={row} />
                </>
            )}
        </>
    );
}

/*
 * One menu for a project wherever it is named: its tab, its heading in the sidebar and the switcher.
 * `leading` holds what only one of those places offers, such as the pin of a tab.
 */
export function ProjectActions({
    row,
    platform,
    current,
    leading,
    onSettings,
    onClose
}: {
    row: ProjectMenuRow;
    platform: string | null;
    current: boolean;
    leading?: ReactNode;
    onSettings?(): void;
    onClose?(): void;
}) {
    const { t } = useTranslation('shell');

    return (
        <>
            {leading !== undefined && (
                <>
                    {leading}
                    <Menu.Separator />
                </>
            )}
            <ProjectPlaceActions row={row} platform={platform} current={current} />
            {onSettings !== undefined && (
                <>
                    <Menu.Separator />
                    <Menu.Item onClick={onSettings}>
                        <Icon icon={Settings2} size={14} /> {t('projectMenu.projectSettings')}
                    </Menu.Item>
                </>
            )}
            {onClose !== undefined && (
                <>
                    <Menu.Separator />
                    <Menu.Item onClick={onClose}>
                        <Icon icon={X} size={14} /> {t('projectMenu.closeProject')}
                    </Menu.Item>
                </>
            )}
        </>
    );
}
