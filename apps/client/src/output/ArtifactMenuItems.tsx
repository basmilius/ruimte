import { Icon, Menu } from '@adecore/ui';
import { artifactReferenceId, type Artifact, type ArtifactVersion } from '@ruimte/contracts';
import { Download, FilePlus, FolderArchive, MessageSquarePlus, MonitorDown, PanelLeft, Pin, SquareArrowOutUpRight, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { offerSelection } from '@/chat-offer/selection-to-chat';
import { pinArtifact, useCanRemove, useCopyToThisMachine, usePinCanvases } from '@/output/artifact-actions';
import { canDownloadFile, canDownloadVersion, downloadFile, downloadVersion } from '@/output/artifact-bytes';
import { addArtifactToSidebar } from '@/output/artifact-drag';
import { baseNameOf } from '@/output/file-names';
import { useProject } from '@/state/project';
import { useServers } from '@/state/server';

interface ArtifactMenuItemsProps {
    endpointId: string;

    /* Set for an artifact another machine of the account keeps, which is only opened and copied here. */
    machineId: string | undefined;

    artifact: Artifact;

    /* The version a copy to this machine takes. */
    version: ArtifactVersion;

    /* The version a node on a canvas stays on; null follows the latest. */
    pinVersion: string | null;

    /* The file on screen by its place in the version, which a version of several downloads by itself too. */
    shownFile?: number;

    /* Off where the artifact already is a view of the sidebar. */
    sidebar?: boolean;

    onOpen?: () => void;
    onCopy?: () => void;
    onRemove?: () => void;
}

/*
 * One list for an artifact's "…" menu, a right-click on its row and one on its text; `ContextMenu`
 * draws a `Menu.Item` as its own.
 */
export function ArtifactMenuItems({
    endpointId,
    machineId,
    artifact,
    version,
    pinVersion,
    shownFile,
    sidebar = true,
    onOpen,
    onCopy,
    onRemove
}: ArtifactMenuItemsProps) {
    const { t } = useTranslation('output');
    const canvases = usePinCanvases();
    const canRemove = useCanRemove(endpointId, machineId);
    const inProject = useProject((state) => state.current !== null);

    const open = onOpen !== undefined && (
        <Menu.Item onClick={onOpen}>
            <Icon icon={SquareArrowOutUpRight} size={14} /> {t('menu.open')}
        </Menu.Item>
    );

    if (machineId !== undefined) {
        return (
            <>
                {open}
                {onOpen !== undefined && <Menu.Separator />}
                <CopyHereItem machineId={machineId} artifact={artifact} version={version} />
                <DownloadItems endpointId={endpointId} artifact={artifact} version={version} shownFile={shownFile} />
            </>
        );
    }

    return (
        <>
            {open}
            {onOpen !== undefined && <Menu.Separator />}
            <AddToChatItem endpointId={endpointId} artifact={artifact} version={version} />
            {onCopy !== undefined && (
                <Menu.Item onClick={onCopy}>
                    <Icon icon={FilePlus} size={14} /> {t('menu.copyToProject')}
                </Menu.Item>
            )}
            {inProject && (
                <Menu.SubmenuRoot disabled={canvases.length === 0}>
                    <Menu.SubmenuTrigger disabled={canvases.length === 0}>
                        <Icon icon={Pin} size={14} /> <span className="grow">{t('view.pinToCanvas')}</span>
                    </Menu.SubmenuTrigger>
                    <Menu.Popup className="min-w-48">
                        {canvases.map((view) => (
                            <Menu.Item key={view.id} onClick={() => void pinArtifact(artifact, pinVersion, view.id)}>
                                <span className="truncate">{view.name}</span>
                            </Menu.Item>
                        ))}
                    </Menu.Popup>
                </Menu.SubmenuRoot>
            )}
            {inProject && sidebar && (
                <Menu.Item onClick={() => void addArtifactToSidebar(artifact)}>
                    <Icon icon={PanelLeft} size={14} /> {t('menu.addToSidebar')}
                </Menu.Item>
            )}
            <DownloadItems endpointId={endpointId} artifact={artifact} version={version} shownFile={shownFile} />
            {canRemove && onRemove !== undefined && (
                <>
                    <Menu.Separator />
                    <Menu.Item className="text-status-error" onClick={onRemove}>
                        <Icon icon={Trash2} size={14} /> {t('remove.action')}
                    </Menu.Item>
                </>
            )}
        </>
    );
}

interface DownloadItemsProps {
    endpointId: string;
    artifact: Artifact;
    version: ArtifactVersion;
    shownFile: number | undefined;
}

/* A version of one file downloads as that file, one of several as a zip and, where one is on screen, as that file too. */
function DownloadItems({ endpointId, artifact, version, shownFile }: DownloadItemsProps) {
    const { t } = useTranslation('output');

    if (version.files.length === 1) {
        return <DownloadFileItem endpointId={endpointId} artifact={artifact} version={version} file={0} label={t('view.download')} />;
    }

    return (
        <>
            {shownFile !== undefined && (
                <DownloadFileItem
                    endpointId={endpointId}
                    artifact={artifact}
                    version={version}
                    file={shownFile}
                    label={t('view.downloadNamed', { name: baseNameOf(version.files[shownFile]!.name) })}
                />
            )}
            <Menu.Item disabled={!canDownloadVersion(version)} onClick={() => downloadVersion(endpointId, artifact, version)}>
                <Icon icon={FolderArchive} size={14} /> {t('view.downloadAll')}
            </Menu.Item>
        </>
    );
}

interface DownloadFileItemProps {
    endpointId: string;
    artifact: Artifact;
    version: ArtifactVersion;
    file: number;
    label: string;
}

export function DownloadFileItem({ endpointId, artifact, version, file, label }: DownloadFileItemProps) {
    return (
        <Menu.Item disabled={!canDownloadFile(version.files[file]!)} onClick={() => downloadFile(endpointId, artifact, version, file)}>
            <Icon icon={Download} size={14} /> <span className="max-w-64 truncate">{label}</span>
        </Menu.Item>
    );
}

/* Only for the Output of the open project, since a chat reads no other. */
function AddToChatItem({ endpointId, artifact, version }: { endpointId: string; artifact: Artifact; version: ArtifactVersion }) {
    const { t } = useTranslation('chat');
    const project = useProject((state) => state.current);
    const answers = useServers((state) => state.byEndpoint[endpointId]?.outputReferences === true);

    if (!answers || project?.projectId !== artifact.projectId) {
        return null;
    }

    return (
        <Menu.Item
            onClick={(event) => {
                const { left, top } = event.currentTarget.getBoundingClientRect();

                offerSelection(
                    {
                        block: `#${artifact.title}`,
                        label: artifact.title,
                        source: { folder: project.folder },
                        reference: { id: artifactReferenceId(artifact.artifactId, version.versionId), name: artifact.title }
                    },
                    { x: left, y: top }
                );
            }}
        >
            <Icon icon={MessageSquarePlus} size={14} /> {t('selection.title')}
        </Menu.Item>
    );
}

function CopyHereItem({ machineId, artifact, version }: { machineId: string; artifact: Artifact; version: ArtifactVersion }) {
    const { t } = useTranslation('output');
    const machineCopy = useCopyToThisMachine(machineId, artifact);

    if (machineCopy === null) {
        return null;
    }

    return (
        <Menu.Item disabled={machineCopy.copying} onClick={() => machineCopy.copy(version)}>
            <Icon icon={MonitorDown} size={14} /> {machineCopy.copying ? t('copyHere.copying') : t('copyHere.action')}
        </Menu.Item>
    );
}
