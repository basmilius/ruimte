import { Dialog } from '@adecore/ui';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { computerPictureDialog } from '@/computer/picture-dialog';
import { WindowStage } from '@/computer/WindowStage';
import { useCurrentProjectKey } from '@/state/project';

export function ComputerPictureDialog() {
    const { t } = useTranslation('computer');
    const project = useCurrentProjectKey();
    const request = computerPictureDialog.useRequest();
    // The window may have gone on to another project while this dialog was still loading.
    const requested = request?.project === project ? request : null;
    // The last one asked for, so it stays drawn while the dialog closes.
    const [shown, setShown] = useState(requested);

    if (requested !== null && requested !== shown) {
        setShown(requested);
    }

    // A window of this project is none of the next one's, which opens in the same shell.
    useEffect(() => () => computerPictureDialog.set(null), [project]);

    return (
        <Dialog.Root open={requested !== null} onOpenChange={(open) => !open && computerPictureDialog.set(null)}>
            <Dialog.Popup className="flex h-[min(860px,calc(100dvh-64px))] w-[min(1320px,calc(100vw-64px))] flex-col overflow-hidden p-0">
                <Dialog.Title className="shrink-0 truncate border-b border-border px-4 py-3">
                    {shown?.picture.frame?.picture?.title ?? t('card.window')}
                </Dialog.Title>
                {shown !== null && <WindowStage picture={shown.picture} className="min-h-0 grow" />}
            </Dialog.Popup>
        </Dialog.Root>
    );
}
