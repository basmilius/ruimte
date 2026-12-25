import { EmptyState, ScrollArea } from '@adecore/ui';
import { formatBytes, formatClockDuration } from '@adecore/ui/format';
import type { FsReadBinary } from '@ruimte/contracts';
import clsx from 'clsx';
import { FileAudio, FileVideo } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileContextMenu, FileToolbar } from '@/files/FileToolbar';
import { RevealButton } from '@/files/RevealButton';
import { FILE_FOOTER } from '@/surface/panels/classes';
import { machineResourceOf, revealablePath, useEndpointIdOf, type FileSource } from '@/surface/panels/file-source';
import { useMachineUrl } from '@/transport/machine-url';

interface MediaFileProps {
    kind: 'audio' | 'video';
    source: FileSource;
    name: string;
    read: FsReadBinary;
}

interface Loaded {
    duration: number;
    width: number;
    height: number;
}

/* `canPlayType` knows the container, not its codecs, so it says "maybe" often; an empty answer is the only certain no. */
function canPlay(kind: MediaFileProps['kind'], mime: string): boolean {
    return typeof document !== 'undefined' && document.createElement(kind).canPlayType(mime) !== '';
}

/* Sound or a video in ranges, so the scrubber works: from the daemon's own route, or over a direct connection through the bytes worker. */
export function MediaFile({ kind, source, name, read }: MediaFileProps) {
    const { t } = useTranslation('panels');
    const [loaded, setLoaded] = useState<Loaded | null>(null);
    // The URL that failed, not a flag: a changed file comes under a new one and gets another try.
    const [failedUrl, setFailedUrl] = useState<string | null>(null);
    const endpointId = useEndpointIdOf(source);
    const bytes = useMachineUrl(machineResourceOf(source, read, true), endpointId);
    const path = revealablePath(source);
    const Media = kind;
    const failed = bytes.url !== null && bytes.url === failedUrl;
    const unplayable = !canPlay(kind, read.mime) || failed || bytes.failure !== null;

    return (
        <div className="flex min-h-0 min-w-0 grow flex-col">
            <FileToolbar />
            {/* Black behind a player, the way a player looks everywhere; the sunken ground stays for the message that it cannot play. */}
            <FileContextMenu
                className={clsx('flex min-h-0 grow flex-col', unplayable ? 'bg-surface-sunken' : 'bg-media-bg', !unplayable && kind === 'audio' && 'px-4')}
            >
                {unplayable ? (
                    <ScrollArea axis="both" className="grow" viewportClassName="grid place-items-center p-4">
                        <EmptyState
                            className="select-text"
                            icon={kind === 'audio' ? FileAudio : FileVideo}
                            action={path === null ? undefined : <RevealButton path={path} />}
                        >
                            {t(`file.${kind}.cannotPlay`, { name, mime: read.mime, size: formatBytes(read.size) })}
                            {bytes.failure !== null && ` ${bytes.failure}.`}
                        </EmptyState>
                    </ScrollArea>
                ) : (
                    bytes.url !== null && (
                        <Media
                            controls
                            preload="metadata"
                            src={bytes.url}
                            className={kind === 'audio' ? 'm-auto w-full max-w-2xl' : 'min-h-0 w-full grow'}
                            onLoadedMetadata={(event) => {
                                const media = event.currentTarget;
                                setLoaded({
                                    duration: media.duration,
                                    width: media instanceof HTMLVideoElement ? media.videoWidth : 0,
                                    height: media instanceof HTMLVideoElement ? media.videoHeight : 0
                                });
                            }}
                            onError={() => setFailedUrl(bytes.url)}
                        />
                    )
                )}
            </FileContextMenu>
            <div className={FILE_FOOTER}>
                {kind === 'audio' && loaded !== null && Number.isFinite(loaded.duration) && <span>{formatClockDuration(loaded.duration * 1000)}</span>}
                {kind === 'video' && loaded !== null && loaded.width > 0 && (
                    <span>
                        {loaded.width} x {loaded.height}
                    </span>
                )}
                <span>{formatBytes(read.size)}</span>
                <span>{read.mime}</span>
            </div>
        </div>
    );
}
