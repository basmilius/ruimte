import { messageOf, PromptDialog } from '@adecore/ui';
import { formatBytes } from '@adecore/ui/format';
import type { Artifact, ArtifactVersion } from '@ruimte/contracts';
import { Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ListedArtifact } from '@/output/artifact-list';
import { useEndpointLabel, useEndpoints } from '@/state/endpoints';
import { artifactTabKey, useFiles } from '@/state/files';
import { selectArtifactVersion, useArtifactSelection } from '@/state/open-artifact';
import { useToasts } from '@/state/toasts';
import { machineTransport, pool } from '@/transport';
import { machineAnswers } from '@/transport/features';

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

function closeArtifactTab(artifactId: string): void {
    const tabKey = artifactTabKey(artifactId);
    // `close` takes a key without a loose tab for a database view.
    if (useFiles.getState().tabs.some((tab) => tab.key === tabKey)) {
        useFiles.getState().close(tabKey);
    }
}

/*
 * Asks before an artifact or one version of it goes for good, then removes it on the machine. The
 * last version takes the artifact with it, and an artifact that went closes its view.
 */
export function RemoveArtifactDialog({ endpointId, request, onClose }: { endpointId: string; request: RemoveArtifactRequest | null; onClose(): void }) {
    const { t } = useTranslation('output');
    const machine = useEndpointLabel(endpointId) ?? '';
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
        if (whole) {
            closeArtifactTab(artifact.artifactId);
        }
        // The view goes back to the latest rather than saying the version it showed is gone.
        if (version !== null && useArtifactSelection.getState().versions[artifactTabKey(artifact.artifactId)] === version.versionId) {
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
    artifacts: readonly ListedArtifact[];
    open: boolean;
}

/* What one machine kept of a selection, and why. */
export interface RemoveRefusal {
    endpointId: string;
    machine: string;
    artifacts: readonly ListedArtifact[];
    reason: string;
}

/*
 * Asks before every selected artifact goes whole, then removes them in one request per machine and closes their views.
 * One machine that refuses says so in the dialog; of several, each answers for its own and `onRemoved` gets what was kept.
 */
export function RemoveArtifactsDialog({
    request,
    onClose,
    onRemoved
}: {
    request: RemoveArtifactsRequest | null;
    onClose(): void;
    onRemoved(refused: readonly RemoveRefusal[]): void;
}) {
    const { t } = useTranslation('output');
    const endpoints = useEndpoints((state) => state.endpoints);

    if (request === null || request.artifacts.length === 0) {
        return null;
    }

    const { artifacts } = request;
    const versionCount = artifacts.reduce((sum, artifact) => sum + artifact.versionCount, 0);
    const totalBytes = artifacts.reduce((sum, artifact) => sum + artifact.totalBytes, 0);

    const machines = [...new Set(artifacts.map((artifact) => artifact.endpointId))].map((endpointId) => ({
        endpointId,
        machine: endpoints.find((endpoint) => endpoint.id === endpointId)?.label ?? '',
        artifacts: artifacts.filter((artifact) => artifact.endpointId === endpointId)
    }));

    const removeFrom = async (endpointId: string, listed: readonly ListedArtifact[]): Promise<number> => {
        const connection = pool.statusOf(endpointId);

        if (connection.status === 'open' && !machineAnswers(connection, 'artifact.removeMany')) {
            throw new Error(t('remove.outdated'));
        }

        const { freedBytes } = await machineTransport(endpointId).request('artifact.removeMany', { artifactIds: listed.map(({ artifactId }) => artifactId) });

        for (const { artifactId } of listed) {
            closeArtifactTab(artifactId);
        }

        return freedBytes;
    };

    const confirm = async (): Promise<void> => {
        const results = await Promise.allSettled(machines.map((entry) => removeFrom(entry.endpointId, entry.artifacts)));
        const freed = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));

        const refused = results.flatMap((result, i): RemoveRefusal[] =>
            result.status === 'rejected' ? [{ ...machines[i]!, reason: messageOf(result.reason, t('remove.failedMany')) }] : []
        );

        if (machines.length === 1 && refused.length === 1) {
            throw new Error(refused[0]!.reason);
        }

        if (freed.length > 0) {
            const size = formatBytes(freed.reduce((sum, bytes) => sum + bytes, 0));
            useToasts.getState().show({ kind: 'success', title: t('remove.removed'), description: t('remove.freed', { size }) });
        }

        onRemoved(refused);
        onClose();
    };

    return (
        <PromptDialog
            open={request.open}
            title={t('remove.manyTitle', { count: artifacts.length, title: artifacts[0]?.title ?? '' })}
            description={t('remove.description', {
                count: versionCount,
                size: formatBytes(totalBytes),
                machine: machines.map(({ machine }) => machine).join(', ')
            })}
            confirmLabel={t('remove.confirm')}
            confirmIcon={Trash2}
            danger
            onConfirm={confirm}
            onOpenChange={onClose}
        />
    );
}
