import { EmptyState } from '@adecore/ui';
import type { Artifact, ArtifactVersion } from '@ruimte/contracts';
import clsx from 'clsx';
import { CircleAlert } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FileActionsContext } from '@/files/file-actions';
import { FileMarkdown } from '@/files/FileMarkdown';
import { artifactFileRef, useArtifactText } from '@/output/artifact-bytes';
import { isPlainTextMime } from '@/output/artifact-list';
import { ArtifactFileBody } from '@/output/ArtifactFileBody';
import { useArtifact } from '@/output/use-artifact';
import { useMachineAnswers } from '@/transport/features';

interface ResultPreviewProps {
    endpointId: string;
    artifactId: string;
    versionId: string;
    /* Shows all of it, in the window. */
    onExpand(): void;
}

/* The start of what a run delivered: enough to know how it went, with the whole of it a click away. */
export function ResultPreview({ endpointId, artifactId, versionId, onExpand }: ResultPreviewProps) {
    const { t } = useTranslation('routines');
    const answers = useMachineAnswers(endpointId, 'artifact.get');
    const state = useArtifact(endpointId, artifactId, answers);

    if (state.status === 'loading' && answers) {
        return <EmptyState busy>{t('card.readingResult')}</EmptyState>;
    }

    const version = state.status === 'ready' ? state.result.versions.find((candidate) => candidate.versionId === versionId) : undefined;

    if (state.status !== 'ready' || version === undefined) {
        return <EmptyState icon={CircleAlert}>{t('card.resultFailed')}</EmptyState>;
    }

    return <VersionPreview endpointId={endpointId} artifact={state.result.artifact} version={version} onExpand={onExpand} />;
}

function VersionPreview({
    endpointId,
    artifact,
    version,
    onExpand
}: Pick<ResultPreviewProps, 'endpointId' | 'onExpand'> & { artifact: Artifact; version: ArtifactVersion }) {
    const { t } = useTranslation('routines');
    const file = version.files[0];
    const reference = artifactFileRef(artifact, version, 0);
    const textual = file !== undefined && isPlainTextMime(file.mime);
    const text = useArtifactText(endpointId, textual ? reference : null, textual ? file : null);

    if (file === undefined) {
        return <EmptyState>{t('card.noResult')}</EmptyState>;
    }

    if (!textual) {
        return (
            <div className="flex h-72 flex-col overflow-hidden">
                <ArtifactFileBody
                    endpointId={endpointId}
                    reference={reference}
                    file={file}
                    files={version.files}
                    title={artifact.title}
                    createdAt={version.createdAt}
                />
            </div>
        );
    }

    if (text.status !== 'ready') {
        return text.status === 'loading' ? (
            <EmptyState busy>{t('card.readingResult')}</EmptyState>
        ) : (
            <EmptyState icon={CircleAlert}>{t('card.resultFailed')}</EmptyState>
        );
    }

    return (
        <Clipped onExpand={onExpand}>
            {file.mime === 'text/markdown' ? (
                <FileActionsContext.Provider value={null}>
                    <FileMarkdown text={text.text} />
                </FileActionsContext.Provider>
            ) : (
                <pre className="rounded-lg bg-surface-sunken px-3 py-2.5 font-mono text-code break-words whitespace-pre-wrap text-text">{text.text.trim()}</pre>
            )}
        </Clipped>
    );
}

/* Fades out at the bottom only while there is more than it shows. */
function Clipped({ onExpand, children }: { onExpand(): void; children: ReactNode }) {
    const box = useRef<HTMLDivElement>(null);
    const [clipped, setClipped] = useState(false);

    useLayoutEffect(() => {
        const element = box.current;

        if (element === null) {
            return;
        }

        const measure = (): void => setClipped(element.scrollHeight > element.clientHeight + 1);
        const sizes = new ResizeObserver(measure);
        sizes.observe(element);
        // The text may still grow, as its images and code blocks load.
        sizes.observe(element.firstElementChild!);

        return () => sizes.disconnect();
    }, []);

    const press = (event: MouseEvent): void => {
        const onControl = event.target instanceof Element && event.target.closest('a, button, summary') !== null;

        if (clipped && !onControl && window.getSelection()?.isCollapsed !== false) {
            onExpand();
        }
    };

    return (
        // The button in the header does the same for the keyboard.
        <div
            ref={box}
            className={clsx(
                'max-h-72 overflow-hidden px-4 pt-4 select-text',
                clipped && 'cursor-pointer mask-[linear-gradient(black_calc(100%-48px),transparent)]'
            )}
            onClick={press}
        >
            <div>{children}</div>
        </div>
    );
}
