import { ImageThumb } from '@adecore/agents-react/chat/ui';
import { Button, Icon, messageOf } from '@adecore/ui';
import { isImageMime, type FsReadResult } from '@ruimte/contracts';
import clsx from 'clsx';
import { CornerUpRight, Download, ExternalLink, ImageOff, PackagePlus } from 'lucide-react';
import { useEffect, useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { desktop } from '@/desktop/bridge';
import { downloadBlob, saveBlob } from '@/download';
import { useOutputChat } from '@/output/chat-scope';
import { saveToOutput, useOutputProject } from '@/output/save';
import { basenameOf } from '@/paths/file-path';
import { useEndpointId } from '@/state/current-endpoint';
import { fileManagerName, useServer } from '@/state/server';
import { useToasts } from '@/state/toasts';
import { drawsImageMime, imageFormatName } from '@/surface/panels/file-kind';
import { revealFile } from '@/surface/reveal-file';
import { readOnEveryOpen, TransportError } from '@/transport-api/transport';
import { readMachineFile, useMachineUrl } from '@/transport/machine-url';
import { useTransport } from '@/workspace/context';

const PLACES = {
    // The row indents it already.
    tool: { box: '', image: 'max-h-48 max-w-full object-contain' },
    reply: { box: 'my-2', image: 'max-h-70 max-w-full object-contain' }
};

const SAVE_MAX_BYTES = 64 * 1024 * 1024;

type ImageRead = Extract<FsReadResult, { kind: 'binary' }>;

const MAX_LAST_READS = 500;

// What each file was the last time, so an image that mounts again as the thread scrolls takes its place at once.
const lastReads = new Map<string, ImageRead>();

function rememberRead(key: string, read: ImageRead): void {
    lastReads.set(key, read);
    if (lastReads.size > MAX_LAST_READS) {
        lastReads.delete(lastReads.keys().next().value!);
    }
}

/*
 * The image an agent looked at with `Read`. The thread only carries the path, so the daemon is
 * asked what the file is; anything that is not an image draws nothing at all.
 */
export function ReadImage({ path }: { path: string }) {
    return <MachineImage path={path} alt={path} place="tool" saves />;
}

/* An image a reply names by its path on the machine. It sits inside a paragraph, which is why every box here is a span. */
export function MarkdownImage({ path, alt }: { path: string; alt: string }) {
    return <MachineImage path={path} alt={alt === '' ? path : alt} place="reply" />;
}

function MachineImage({ path, alt, place, saves = false }: { path: string; alt: string; place: keyof typeof PLACES; saves?: boolean }) {
    const { t } = useTranslation(['chat', 'panels', 'output']);
    const chatId = useOutputChat();
    const [saving, setSaving] = useState(false);
    const platform = useServer((s) => s.platform);
    const [failure, setFailure] = useState<Error | null>(null);
    const transport = useTransport();
    const endpointId = useEndpointId();
    const readKey = `${endpointId}\n${path}`;
    const [read, setRead] = useState<FsReadResult | null>(() => lastReads.get(readKey) ?? null);
    const outputProject = useOutputProject(endpointId);
    const binary = read?.kind === 'binary' && isImageMime(read.mime) ? read : null;
    const drawable = binary !== null && drawsImageMime(binary.mime);
    const source = useMachineUrl(
        binary === null || !drawable ? null : { kind: 'file', path, mtime: binary.mtime, size: binary.size, mime: binary.mime },
        endpointId
    );

    useEffect(() => {
        let cancelled = false;
        const stop = readOnEveryOpen(transport, () => {
            transport
                .request('fs.read', { path })
                .then((result) => {
                    if (cancelled) {
                        return;
                    }
                    if (result.kind === 'binary') {
                        rememberRead(readKey, result);
                    }
                    setFailure(null);
                    setRead(result);
                })
                .catch((e: Error) => {
                    // A link that dropped says nothing about the file, and the next open asks again.
                    if (!cancelled && transport.status === 'open') {
                        setFailure(e);
                    }
                });
        });

        return () => {
            cancelled = true;
            stop();
        };
    }, [transport, path, readKey]);

    if (failure !== null) {
        const gone = failure instanceof TransportError && failure.code === 'not-found';
        return (
            <span className={clsx(PLACES[place].box, 'flex items-center gap-1.5 text-xs text-text-faint')}>
                <Icon icon={ImageOff} size={12} /> {gone ? t('image.gone') : messageOf(failure)}
            </span>
        );
    }
    if (binary === null) {
        return null;
    }
    if (!drawable) {
        return (
            <span className={clsx(PLACES[place].box, 'flex items-center gap-1.5 text-xs text-text-faint')}>
                <Icon icon={ImageOff} size={12} /> {t('image.notShown', { format: imageFormatName(binary.mime) })}
                <Button size="sm" onClick={() => revealFile(transport, path)}>
                    <Icon icon={CornerUpRight} size={14} /> {t('panels:file.revealIn', { app: fileManagerName(platform) })}
                </Button>
            </span>
        );
    }
    const withBytes = (title: string, use: (image: Blob, name: string) => Promise<void> | void): void => {
        void readMachineFile(endpointId, { path, mtime: binary.mtime, size: binary.size }, SAVE_MAX_BYTES)
            .then((bytes) => use(new Blob([bytes], { type: binary.mime }), basenameOf(path)))
            .catch((error: unknown) => useToasts.getState().show({ kind: 'error', title, description: messageOf(error) }));
    };
    const openImage = async (image: Blob, name: string): Promise<void> => {
        const bridge = desktop();
        if (bridge?.openImage) {
            await bridge.openImage(name, new Uint8Array(await image.arrayBuffer()), image.type);
        } else {
            downloadBlob(image, name);
        }
    };
    const menu: ComponentProps<typeof ImageThumb>['menu'] = [
        { id: 'image.open', group: 'open', label: t('image.open'), icon: ExternalLink, run: () => withBytes(t('generatedImage.openFailed'), openImage) },
        {
            id: 'image.save',
            group: 'open',
            label: t('image.saveAs'),
            icon: Download,
            run: () => withBytes(t('generatedImage.saveFailed'), (image, name) => saveBlob(image, name, image.type))
        },
        {
            id: 'image.reveal',
            group: 'open',
            label: t('panels:file.revealIn', { app: fileManagerName(platform) }),
            icon: CornerUpRight,
            run: () => revealFile(transport, path)
        }
    ];
    const projectId = saves && chatId !== null ? outputProject : null;
    const save = (): void => {
        if (chatId === null || projectId === null) {
            return;
        }
        setSaving(true);
        void saveToOutput(endpointId, projectId, { kind: 'image', chatId, path }).finally(() => setSaving(false));
    };
    return (
        <span className={clsx(PLACES[place].box, 'flex items-start gap-2')}>
            <ImageThumb source={{ ...source, key: readKey }} alt={alt} className={PLACES[place].image} menu={menu} />
            {projectId !== null && (
                <Button size="xs" disabled={saving} onClick={save}>
                    <Icon icon={PackagePlus} size={12} /> {t('output:chat.save')}
                </Button>
            )}
        </span>
    );
}
