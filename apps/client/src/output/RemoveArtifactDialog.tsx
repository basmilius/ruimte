import { PromptDialog } from '@adecore/ui';
import { formatBytes } from '@adecore/ui/format';
import type { Artifact, ArtifactSummary, ArtifactVersion } from '@ruimte/contracts';
import { Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useEndpoints } from '@/state/endpoints';
import { artifactTabKey, useFiles } from '@/state/files';
import { selectArtifactVersion, useArtifactSelection } from '@/state/open-artifact';
import { useToasts } from '@/state/toasts';
import { machineTransport } from '@/transport';

/*
 * One opening of the remove question. It stays after a close, so the dialog keeps what it showed
 * while it fades out. `version` null is the artifact whole.
 */
export interface RemoveArtifactRequest {
    artifact: Artifact;
    version: ArtifactVersion | null;
    versionCount: number;
    totalBytes: number;
    open: boolean;
}

/*
 * Asks before an artifact or one version of it goes for good, then removes it on the machine. The
 * last version takes the artifact with it, and an artifact that went closes its view.
 */
export function RemoveArtifactDialog({ endpointId, request, onClose }: { endpointId: string; request: RemoveArtifactRequest | null; onClose(): void }) {
    const { t } = useTranslation('output');
    const machine = useEndpoints((s) => s.endpoints.find((entry) => entry.id === endpointId)?.label ?? '');
    if (request === null) {
        return null;
    }
    const { artifact, version } = request;
    const whole = version === null || request.versionCount === 1;

    const confirm = async (): Promise<void> => {
        const result = await machineTransport(endpointId).request('artifact.remove', {
            artifactId: artifact.artifactId,
            ...(version === null ? {} : { versionIds: [version.versionId] })
        });
        const tabKey = artifactTabKey(artifact.artifactId);
        if (whole && useFiles.getState().tabs.some((tab) => tab.key === tabKey)) {
            useFiles.getState().close(tabKey);
        }
        // The view goes back to the latest rather than saying the version it showed is gone.
        if (version !== null && useArtifactSelection.getState().versions[tabKey] === version.versionId) {
            selectArtifactVersion(artifact.artifactId, null);
        }
        useToasts.getState().show({ kind: 'success', title: t('remove.removed'), description: t('remove.freed', { size: formatBytes(result.freedBytes) }) });
        onClose();
    };

    const description =
        version === null
            ? t('remove.description', { count: request.versionCount, size: formatBytes(request.totalBytes), machine })
            : t('remove.versionDescription', { size: formatBytes(version.bytes), machine });
    return (
        <PromptDialog
            open={request.open}
            title={version === null ? t('remove.title', { title: artifact.title }) : t('remove.versionTitle', { number: version.number })}
            description={
                version !== null && whole ? (
                    <>
                        {description} {t('remove.lastVersion', { title: artifact.title })}
                    </>
                ) : (
                    description
                )
            }
            confirmLabel={t('remove.confirm')}
            confirmIcon={Trash2}
            danger
            fallbackMessage={t('remove.failed')}
            onConfirm={confirm}
            onOpenChange={onClose}
        />
    );
}

/* One opening of the question for a selection in Output. Like a single one, it stays after a close. */
export interface RemoveArtifactsRequest {
    artifacts: readonly ArtifactSummary[];
    open: boolean;
}

/* Asks before every selected artifact goes whole, then removes them in one request and closes their views. */
export function RemoveArtifactsDialog({
    endpointId,
    request,
    onClose,
    onRemoved
}: {
    endpointId: string;
    request: RemoveArtifactsRequest | null;
    onClose(): void;
    onRemoved(): void;
}) {
    const { t } = useTranslation('output');
    const machine = useEndpoints((s) => s.endpoints.find((entry) => entry.id === endpointId)?.label ?? '');

    if (request === null || request.artifacts.length === 0) {
        return null;
    }

    const { artifacts } = request;
    const versionCount = artifacts.reduce((sum, artifact) => sum + artifact.versionCount, 0);
    const totalBytes = artifacts.reduce((sum, artifact) => sum + artifact.totalBytes, 0);

    const confirm = async (): Promise<void> => {
        const result = await machineTransport(endpointId).request('artifact.removeMany', { artifactIds: artifacts.map((artifact) => artifact.artifactId) });

        for (const artifact of artifacts) {
            const tabKey = artifactTabKey(artifact.artifactId);

            if (useFiles.getState().tabs.some((tab) => tab.key === tabKey)) {
                useFiles.getState().close(tabKey);
            }
        }

        useToasts.getState().show({ kind: 'success', title: t('remove.removed'), description: t('remove.freed', { size: formatBytes(result.freedBytes) }) });
        onRemoved();
        onClose();
    };

    return (
        <PromptDialog
            open={request.open}
            title={t('remove.manyTitle', { count: artifacts.length, title: artifacts[0]?.title ?? '' })}
            description={t('remove.description', { count: versionCount, size: formatBytes(totalBytes), machine })}
            confirmLabel={t('remove.confirm')}
            confirmIcon={Trash2}
            danger
            fallbackMessage={t('remove.failedMany')}
            onConfirm={confirm}
            onOpenChange={onClose}
        />
    );
}
