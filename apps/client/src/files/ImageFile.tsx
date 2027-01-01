import { ButtonGroup, EmptyState, ScrollArea, Separator } from '@adecore/ui';
import { formatBytes } from '@adecore/ui/format';
import type { FsReadBinary } from '@ruimte/contracts';
import { Fullscreen, ImageOff, Ratio } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FileContextMenu, FileToolbar, FileToolbarToggle } from '@/files/FileToolbar';
import { RevealButton } from '@/files/RevealButton';
import { CopyImageButton, CopyImageItem } from '@/surface/CopyImage';
import { FILE_FOOTER } from '@/surface/panels/classes';
import { drawsImageMime, imageFormatName } from '@/surface/panels/file-kind';
import { machineResourceOf, revealablePath, useEndpointIdOf, type FileSource } from '@/surface/panels/file-source';
import { useMachineUrl } from '@/transport/machine-url';

export type Zoom = 'fit' | 'full';

/* How large the image is drawn. Without `onZoom` the pair is disabled, keeping its place while another view of the file is up. */
export function ImageZoomButtons({ zoom, onZoom }: { zoom: Zoom; onZoom?: (zoom: Zoom) => void }) {
    const { t } = useTranslation('panels');
    const disabled = onZoom === undefined;
    return (
        <ButtonGroup>
            <FileToolbarToggle icon={Fullscreen} label={t('file.image.fit')} active={zoom === 'fit'} disabled={disabled} onClick={() => onZoom?.('fit')} />
            <FileToolbarToggle icon={Ratio} label={t('file.image.actual')} active={zoom === 'full'} disabled={disabled} onClick={() => onZoom?.('full')} />
        </ButtonGroup>
    );
}

interface ImageFileProps {
    source: FileSource;
    name: string;
    read: FsReadBinary;
    toolbarExtra?: ReactNode;
    /* What a right-click offers for an image that is no file on disk. */
    menu?: ReactNode;
}

/* An image from the daemon's own route, on a plain surface: a checkerboard would fight every icon
   drawn for a light background. */
export function ImageFile({ source, name, read, toolbarExtra, menu }: ImageFileProps) {
    const { t } = useTranslation('panels');
    const [zoom, setZoom] = useState<Zoom>('fit');
    const [size, setSize] = useState<{ width: number; height: number } | null>(null);
    // The URL that failed, not a flag: a changed file comes under a new one and gets another try.
    const [failedUrl, setFailedUrl] = useState<string | null>(null);
    const endpointId = useEndpointIdOf(source);
    const drawable = drawsImageMime(read.mime);
    const bytes = useMachineUrl(drawable ? machineResourceOf(source, read) : null, endpointId);
    const failed = bytes.url !== null && bytes.url === failedUrl;
    const shownUrl = failed ? null : bytes.url;
    const path = revealablePath(source);

    return (
        <div className="flex min-h-0 min-w-0 grow flex-col">
            {drawable ? (
                <FileToolbar>
                    {toolbarExtra}
                    {toolbarExtra !== undefined && <Separator />}
                    <ImageZoomButtons zoom={zoom} onZoom={setZoom} />
                    <CopyImageButton url={shownUrl} />
                </FileToolbar>
            ) : (
                <FileToolbar>{toolbarExtra}</FileToolbar>
            )}
            <FileContextMenu
                className="flex min-h-0 grow flex-col bg-surface-sunken"
                leading={shownUrl === null ? undefined : <CopyImageItem url={shownUrl} />}
                menu={menu}
            >
                <ScrollArea axis="both" className="grow" viewportClassName="grid place-items-center p-4">
                    {!drawable ? (
                        <EmptyState className="select-text" icon={ImageOff} action={path === null ? undefined : <RevealButton path={path} />}>
                            {t('file.image.notShown', { name, format: imageFormatName(read.mime) })}
                        </EmptyState>
                    ) : failed || bytes.failure !== null ? (
                        <EmptyState icon={ImageOff}>{t('file.image.failed', { name, reason: bytes.failure ?? t('file.image.maybeChanged') })}</EmptyState>
                    ) : (
                        bytes.url !== null && (
                            <img
                                src={bytes.url}
                                alt={name}
                                className={zoom === 'fit' ? 'h-auto max-w-full' : 'max-w-none'}
                                onLoad={(event) => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
                                onError={() => setFailedUrl(bytes.url)}
                            />
                        )
                    )}
                </ScrollArea>
            </FileContextMenu>
            <div className={FILE_FOOTER}>
                {/* An SVG without a width of its own reports nothing, and 0 x 0 is worse than no line at all. */}
                {size !== null && size.width > 0 && (
                    <span>
                        {size.width} x {size.height}
                    </span>
                )}
                <span>{formatBytes(read.size)}</span>
                <span>{read.mime}</span>
            </div>
        </div>
    );
}
