import { Button, CloseButton, Dialog, FormError, Icon } from '@adecore/ui';
import type { AgentKind } from '@ruimte/contracts';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ProvidersPane } from '@/providers/ProvidersPane';
import { WorkspaceEndpointContext } from '@/state/current-endpoint';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { closeOnEscape } from '@/surface/close-on-escape';

interface InstallCliDialogProps {
    /* The CLI whose install page it opens on; null while it is closed. */
    kind: AgentKind | null;
    checking: boolean;
    failure: string | null;
    onCheck(): void;
    onClose(): void;
}

/*
 * The install page of the settings, over the first-run tasks and always about the machine this window runs beside.
 * Restarting comes after Check again, since the app reads the PATH of the login shell only when it starts.
 */
export function InstallCliDialog({ kind, checking, failure, onCheck, onClose }: InstallCliDialogProps) {
    const { t } = useTranslation(['onboarding', 'common']);
    // What the popup keeps showing while it animates closed, after the kind is gone.
    const [shown, setShown] = useState(kind);

    if (kind !== null && kind !== shown) {
        setShown(kind);
    }

    return (
        <Dialog.Root open={kind !== null} onOpenChange={(open) => !open && onClose()}>
            <Dialog.Popup className="flex h-[580px] w-[944px] flex-col" onKeyDown={closeOnEscape(onClose)}>
                <header className="flex items-center gap-3 px-5 py-4">
                    <Dialog.Title className="grow">{t('providers.installTitle')}</Dialog.Title>
                    <CloseButton label={t('common:action.close')} dialog />
                </header>
                {shown !== null && (
                    <WorkspaceEndpointContext value={LOCAL_ENDPOINT_ID}>
                        <ProvidersPane target={`providers.install.${shown}`} />
                    </WorkspaceEndpointContext>
                )}
                <footer className="flex min-h-15 items-center gap-3 border-t border-border px-5 py-3.5">
                    <div className="min-w-0 grow">
                        {failure === null ? <p className="text-xs text-text-muted">{t('providers.notFound')}</p> : <FormError>{failure}</FormError>}
                    </div>
                    <Button disabled={checking} onClick={onCheck}>
                        <Icon icon={RefreshCw} size={14} className={checking ? 'animate-spin' : undefined} /> {t('providers.checkAgain')}
                    </Button>
                </footer>
            </Dialog.Popup>
        </Dialog.Root>
    );
}
