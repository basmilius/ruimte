import { EmptyState, Separator } from '@adecore/ui';
import { formatBytes } from '@adecore/ui/format';
import type { FsReadBinary, FsReadText } from '@ruimte/contracts';
import i18next from 'i18next';
import { FileWarning, Image } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CodeFile } from '@/files/CodeFile';
import { FileToolbar } from '@/files/FileToolbar';
import { ImageFile, ImageZoomButtons } from '@/files/ImageFile';
import { useSourceToggle } from '@/files/use-source-toggle';
import { useEndpointId } from '@/state/current-endpoint';
import { fileSource } from '@/surface/panels/file-source';
import { TransportError } from '@/transport-api/transport';
import { readLargeText, TEXT_MAX_BYTES } from '@/transport/large-text';

type SourceRead = { status: 'loading' } | { status: 'failed'; message: string } | { status: 'ready'; read: FsReadText };

/*
 * An SVG drawn as the picture it is, with its markup a click away. The daemon names an SVG an image, so
 * `fs.read` never sends its text: the source view fetches the bytes over the file route, and only once a
 * person asks for it.
 */
export function SvgFile({ path, name, read }: { path: string; name: string; read: FsReadBinary }) {
    const { t } = useTranslation('panels');
    const { source, toggle } = useSourceToggle(path, Image, { label: t('file.view.preview'), afterSave: t('file.view.previewAfterSave') });
    const endpointId = useEndpointId();
    const [text, setText] = useState<SourceRead>({ status: 'loading' });
    const { size, mtime } = read;

    useEffect(() => {
        if (!source) {
            return undefined;
        }
        const controller = new AbortController();
        readLargeText(endpointId, path, { kind: 'too-large', size, mtime }, null, { signal: controller.signal })
            .then((fetched) => {
                if (controller.signal.aborted) {
                    return;
                }
                setText(
                    fetched.kind === 'text'
                        ? { status: 'ready', read: { ...fetched, language: 'xml' } }
                        : {
                              status: 'failed',
                              message:
                                  fetched.kind === 'too-large'
                                      ? i18next.t('panels:file.tooLarge', { name, size: formatBytes(size), limit: formatBytes(TEXT_MAX_BYTES) })
                                      : i18next.t('panels:file.readFailed')
                          }
                );
            })
            .catch((error: unknown) => {
                if (!controller.signal.aborted) {
                    setText({ status: 'failed', message: error instanceof TransportError ? error.message : i18next.t('panels:file.readFailed') });
                }
            });
        return () => {
            controller.abort();
        };
    }, [source, endpointId, path, name, size, mtime]);

    if (!source) {
        return <ImageFile source={fileSource(path)} name={name} read={read} toolbarExtra={toggle} />;
    }
    // The zoom pair stays in its place while the source is up, so the toggle does not move under the pointer.
    const controls = (
        <>
            {toggle}
            <Separator />
            <ImageZoomButtons zoom="fit" />
        </>
    );
    if (text.status === 'ready') {
        return <CodeFile path={path} read={text.read} toolbarExtra={controls} />;
    }
    return (
        <div className="flex min-h-0 min-w-0 grow flex-col">
            <FileToolbar>{controls}</FileToolbar>
            {text.status === 'failed' && <EmptyState icon={FileWarning}>{text.message}</EmptyState>}
        </div>
    );
}
