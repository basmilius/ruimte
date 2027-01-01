import { Icon, Menu } from '@adecore/ui';
import type { UsageProject } from '@ruimte/contracts';
import { AppWindow, FolderOpen } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { openProjectAction } from '@/project/open-actions';
import { ProjectFolderActions } from '@/project/ProjectActions';
import { canOpenWindows, openInNewWindow } from '@/project/windows';
import { endpointKey } from '@/state/keys';
import { currentProjectKey } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { useServers } from '@/state/server';
import { useEndpointConnection } from '@/transport/status';
import { usageDialog } from '@/usage/dialog';

/* A folder that is no project of this machine offers only its folder, and so does the project this window already shows. The Chats project names no folder a person reads. */
export function UsageProjectActions({ endpointId, project }: { endpointId: string; project: UsageProject }) {
    const { t } = useTranslation(['usage', 'shell']);
    const { folder, projectId } = project;
    const platform = useServers((s) => s.byEndpoint[endpointId]?.platform ?? null);
    const connected = useEndpointConnection(endpointId).status === 'open';
    const gone = useProjectList((s) =>
        s.projects.some((row) => row.endpointId === endpointId && row.summary.projectId === projectId && !row.summary.available)
    );
    const chats = useProjectList((s) =>
        s.projects.some((row) => row.endpointId === endpointId && row.summary.projectId === projectId && row.summary.scratch === true)
    );
    const opens = projectId !== null && currentProjectKey() !== endpointKey(endpointId, projectId);

    return (
        <>
            {opens && (
                <Menu.Item
                    disabled={gone}
                    onClick={() => {
                        usageDialog.set(false);
                        openProjectAction(endpointId, projectId);
                    }}
                >
                    <Icon icon={FolderOpen} size={14} /> {t('project.open')}
                </Menu.Item>
            )}
            {opens && canOpenWindows() && (
                <Menu.Item disabled={gone} onClick={() => openInNewWindow(endpointId, projectId)}>
                    <Icon icon={AppWindow} size={14} /> {t('shell:projectMenu.openInNewWindow')}
                </Menu.Item>
            )}
            {!chats && <ProjectFolderActions endpointId={endpointId} folder={folder} platform={platform} connected={connected} />}
        </>
    );
}
