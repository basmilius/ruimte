import { Button } from '@adecore/ui';
import { SettingsRow } from '@adecore/ui/settings';
import type { CaptureFolder } from '@ruimte/desktop-bridge';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { captureErrorText } from '@/capture/problems';
import { desktop } from '@/desktop/bridge';
import { useToasts } from '@/state/toasts';

/* Where recordings and screenshots go. The shell keeps it and opens the folder dialog itself. */
export function CaptureFolderRow() {
    const { t } = useTranslation('settings');
    const files = desktop()?.captureFiles;
    const [folder, setFolder] = useState<CaptureFolder | null>(null);

    const take = async (asked: Promise<CaptureFolder | null>): Promise<void> => {
        try {
            const next = await asked;

            if (next !== null) {
                setFolder(next);
            }
        } catch (error) {
            useToasts.getState().show({ kind: 'error', title: t('views.capture.folder.failed'), description: captureErrorText(error) });
        }
    };

    useEffect(() => {
        let mounted = true;

        void desktop()
            ?.captureFiles?.folder()
            .then(
                (current) => {
                    if (mounted) {
                        setFolder(current);
                    }
                },
                (error: unknown) => console.warn('[capture] the folder could not be read', error)
            );

        return () => {
            mounted = false;
        };
    }, []);

    if (files === undefined) {
        return null;
    }

    return (
        <SettingsRow
            searchId="views.capture.folder"
            label={t('views.capture.folder.label')}
            description={t('views.capture.folder.description')}
            control={
                <span className="flex items-center gap-2">
                    <Button variant="secondary" onClick={() => void take(files.chooseFolder())}>
                        {t('views.capture.folder.choose')}
                    </Button>
                    {folder?.chosen === true && (
                        <Button variant="secondary" onClick={() => void take(files.resetFolder())}>
                            {t('views.capture.folder.reset')}
                        </Button>
                    )}
                </span>
            }
        >
            {folder !== null && <p className="min-w-0 font-mono text-xs break-all text-text-muted">{folder.path}</p>}
        </SettingsRow>
    );
}
