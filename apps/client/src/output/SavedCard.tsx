import { LineCard } from '@adecore/agents-react/chat/ui';
import { Button, Icon } from '@adecore/ui';
import type { ArtifactSummary, ArtifactVersion } from '@ruimte/contracts';
import { useContext, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { startArtifactDrag } from '@/output/artifact-drag';
import { useOpenArtifact, useOutputMachineId } from '@/output/artifact-opener';
import { OutputShownBesideContext } from '@/output/chat-scope';
import { kindIcon } from '@/output/kinds';
import { savedPreviewOf, type SavedPreviewOf } from '@/output/saved-preview';
import { SavedPreview } from '@/output/SavedPreview';

export interface Saved {
    artifact: Pick<ArtifactSummary, 'artifactId' | 'title' | 'kind'>;
    version: ArtifactVersion;
    latest: boolean;
}

/*
 * The versions a turn of a chat saved, a card each; the timeline gives them the room around them. An artifact's last
 * version among them shows what it holds when one of its files draws inline.
 */
export function SavedCard({ endpointId, saved }: { endpointId: string; saved: readonly Saved[] }) {
    const shownBeside = useContext(OutputShownBesideContext);

    return (
        <div className="flex flex-col gap-1.5">
            {saved.map((entry, index) => {
                const preview =
                    entry.artifact.artifactId === shownBeside || saved.slice(index + 1).some((later) => later.artifact.artifactId === entry.artifact.artifactId)
                        ? null
                        : savedPreviewOf(entry.version);

                return <SavedVersion key={entry.version.versionId} endpointId={endpointId} entry={entry} preview={preview} />;
            })}
        </div>
    );
}

/* One version. It stands open where it has something to show, since the agent's reply leaves out what this shows. */
function SavedVersion({ endpointId, entry, preview }: { endpointId: string; entry: Saved; preview: SavedPreviewOf | null }) {
    const { t } = useTranslation('output');
    const [expanded, setExpanded] = useState(true);
    const openArtifact = useOpenArtifact();
    const machineId = useOutputMachineId(endpointId);
    const { artifact, version, latest } = entry;
    const draggable = machineId === undefined;
    const number = version.number === 1 ? undefined : t('card.version', { number: version.number });
    const what = number === undefined ? t('card.saved') : `${t('card.saved')}, ${number}`;
    const open = (): void => openArtifact(artifact.artifactId, artifact.title, latest ? null : version.versionId, version.versionId, machineId);

    return (
        <LineCard
            icon={<Icon icon={kindIcon(artifact.kind)} size={12} />}
            name={artifact.title}
            detail={t('card.saved')}
            side={number}
            open={preview !== null && expanded}
            folds={preview !== null}
            aria-label={t('card.row', { title: artifact.title, what })}
            onClick={preview === null ? open : () => setExpanded(!expanded)}
            draggable={draggable}
            onDragStart={(event) => draggable && startArtifactDrag(event.dataTransfer, artifact)}
        >
            {preview !== null && (
                <div className="flex flex-col gap-2">
                    <SavedPreview endpointId={endpointId} entry={entry} preview={preview} />
                    <Button size="xs" variant="secondary" className="self-start" onClick={open}>
                        {t('menu.open')}
                    </Button>
                </div>
            )}
        </LineCard>
    );
}
