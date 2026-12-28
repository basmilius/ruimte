import { PromptDialog } from '@adecore/ui';
import { useTranslation } from 'react-i18next';
import { AddMachineDialog } from '@/machine-ui/AddMachineDialog';
import { LinkMachineDialog } from '@/machine-ui/LinkMachineDialog';
import { inHomeWords } from './home-errors';
import { forgetHomeDevice } from './pages';
import { forgetDeviceDialog, settleTakeOver, takeOverDialog } from './take-over';
import { addMachineDialog } from './ways';

export function HomeDialogs() {
    const { t } = useTranslation('home');
    const take = takeOverDialog.useRequest();
    const forget = forgetDeviceDialog.useRequest();
    const machine = addMachineDialog.useRequest();

    return (
        <>
            <PromptDialog
                open={take !== null}
                title={t(take?.changed ? 'take.changedTitle' : 'take.title', { device: take?.device.name ?? '' })}
                description={t(take?.changed ? 'take.changedDescription' : 'take.description')}
                confirmLabel={t('take.confirm')}
                fallbackMessage={t('take.failed', { device: take?.device.name ?? '' })}
                onConfirm={() => (take === null ? undefined : inHomeWords(settleTakeOver(take)))}
                onOpenChange={() => takeOverDialog.set(null)}
            />
            <PromptDialog
                open={forget !== null}
                title={t('forget.title', { device: forget?.device.name ?? '' })}
                description={t('forget.description')}
                confirmLabel={t('forget.confirm')}
                danger
                onConfirm={async () => {
                    if (forget !== null) {
                        await inHomeWords(forgetHomeDevice(forget.endpointId, forget.device.id));
                        forgetDeviceDialog.set(null);
                    }
                }}
                onOpenChange={() => forgetDeviceDialog.set(null)}
            />
            <AddMachineDialog
                open={machine === 'add'}
                onOpenChange={(open) => addMachineDialog.set(open ? 'add' : null)}
                onLinkWithCode={() => addMachineDialog.set('link')}
            />
            <LinkMachineDialog open={machine === 'link'} initialCode={null} onOpenChange={(open) => addMachineDialog.set(open ? 'link' : null)} />
        </>
    );
}
