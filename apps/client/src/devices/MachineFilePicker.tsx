import { Button, Checkbox, CloseButton, FormError, Icon, IconButton, MiddleTruncate, messageOf, ScrollArea } from '@adecore/ui';
import { DEVICE_ADD_MEDIA_MAX, type FsEntry, type FsListResult } from '@ruimte/contracts';
import { CornerLeftUp, File, Folder } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { folderAbove, separatorFor } from '@/paths/machine-path';
import { serverInfoOf, useServers } from '@/state/server';
import { transportFor, type Transport } from '@/transport';

/* The folder browsing starts in, in full, since only `fs.browse` reads a tilde. The one a person set may be gone since, and home always exists. */
async function startFolderOf(transport: Transport, configured: string): Promise<string> {
    if (configured !== '') {
        const { parentPath, exists } = await transport.request('fs.browse', { partialPath: `${configured}/` });

        if (exists !== false) {
            return parentPath;
        }
    }

    return (await transport.request('fs.browse', { partialPath: '~/' })).parentPath;
}

/*
 * Files of the machine a device runs on, one folder at a time, so a person on another machine picks a
 * file there the same way. A folder `pickable` takes is a file to it, as an app bundle is.
 */
export function MachineFilePicker({
    endpointId,
    start,
    pickable,
    multiple = false,
    confirmLabel,
    onPick,
    onCancel
}: {
    endpointId: string;
    /* Null starts where browsing starts on the machine. */
    start: string | null;
    pickable: (path: string) => boolean;
    multiple?: boolean;
    /* The button that takes the chosen files, which only `multiple` shows. */
    confirmLabel?: string;
    onPick(paths: string[]): void;
    onCancel(): void;
}) {
    const { t } = useTranslation('machines');
    const platform = useServers((state) => state.byEndpoint[endpointId]?.platform ?? null);
    const [folder, setFolder] = useState(start);
    const [listing, setListing] = useState<FsListResult | null>(null);
    const [failure, setFailure] = useState<string | null>(null);
    const [chosen, setChosen] = useState<readonly string[]>([]);

    useEffect(() => {
        const transport = transportFor(endpointId);

        if (transport === null) {
            return;
        }

        let current = true;

        const list = async (): Promise<FsListResult> => {
            const path = folder ?? (await startFolderOf(transport, serverInfoOf(endpointId).startFolder));

            return transport.request('fs.list', { path });
        };

        void list().then(
            (answer) => {
                if (current) {
                    setListing(answer);
                    setFailure(null);
                }
            },
            (error: unknown) => {
                if (current) {
                    setFailure(messageOf(error));
                }
            }
        );

        return () => {
            current = false;
        };
    }, [endpointId, folder]);

    const shown = folder ?? listing?.path ?? '';
    const parent = folderAbove(shown, separatorFor(platform));
    // Build output counts as hidden in a listing, and that is where an app bundle is, so only dot files stay out.
    const entries = (listing?.entries ?? []).filter((entry) => !entry.name.startsWith('.') && (entry.kind === 'directory' || pickable(entry.path)));
    const choose = (entry: FsEntry): void => {
        if (!multiple) {
            onPick([entry.path]);
            return;
        }
        setChosen((previous) =>
            previous.includes(entry.path) ? previous.filter((path) => path !== entry.path) : [...previous, entry.path].slice(0, DEVICE_ADD_MEDIA_MAX)
        );
    };
    return (
        <div className="flex flex-col gap-1.5">
            <div className="flex min-w-0 items-center gap-1">
                <IconButton icon={CornerLeftUp} size="sm" label={t('device.tools.files.up')} disabled={parent === null} onClick={() => setFolder(parent)} />
                <MiddleTruncate className="min-w-0 grow font-mono text-xs text-text-muted" text={shown} />
                <CloseButton label={t('device.tools.files.cancel')} onClick={onCancel} />
            </div>
            {failure !== null && <FormError>{failure}</FormError>}
            <ScrollArea render={<ul />} className="max-h-48 overflow-hidden rounded-md border border-border" aria-label={t('device.tools.files.list')}>
                {entries.map((entry) => {
                    const file = pickable(entry.path);
                    return (
                        <li key={entry.path}>
                            {file && multiple ? (
                                <div className="flex min-w-0 items-center gap-2 px-2 py-1 text-sm">
                                    <Checkbox checked={chosen.includes(entry.path)} label={entry.name} onCheckedChange={() => choose(entry)} />
                                    <span className="truncate">{entry.name}</span>
                                </div>
                            ) : (
                                <button
                                    type="button"
                                    className="flex w-full min-w-0 items-center gap-2 px-2 py-1 text-left text-sm hover:bg-surface-hover"
                                    onClick={() => (file ? choose(entry) : setFolder(entry.path))}
                                >
                                    <Icon icon={file ? File : Folder} size={14} className="shrink-0 text-text-muted" />
                                    <span className="truncate">{entry.name}</span>
                                </button>
                            )}
                        </li>
                    );
                })}
                {listing !== null && entries.length === 0 && <li className="px-2 py-1 text-xs text-text-muted">{t('device.tools.files.empty')}</li>}
            </ScrollArea>
            {multiple && (
                <Button size="sm" variant="primary" className="self-end" disabled={chosen.length === 0} onClick={() => onPick([...chosen])}>
                    {confirmLabel}
                </Button>
            )}
        </div>
    );
}
