import { PromptDialog } from '@adecore/ui';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { AddMachineDialog } from '@/machine-ui/AddMachineDialog';
import { LinkMachineDialog } from '@/machine-ui/LinkMachineDialog';
import { conversationDialog } from './conversation';
import { inHomeWords } from './home-errors';
import { HomeRoutines } from './HomeRoutines';
import { forgetHomeDevice } from './pages';
import { forgetDeviceDialog, settleTakeOver, takeOverDialog } from './take-over';
import { addMachineDialog } from './ways';

export function HomeDialogs({ machineId }: { machineId: string | null }) {
    const { t } = useTranslation('home');
    const take = takeOverDialog.useRequest();
    const forget = forgetDeviceDialog.useRequest();
    const machine = addMachineDialog.useRequest();

    // A project that opens takes Home off the screen, and a dialog left open would hold its keys and come back with Home.
    useEffect(() => () => addMachineDialog.set(null), []);

    // These are about the Home of one machine, and another window may pick another one.
    useEffect(
        () => () => {
            takeOverDialog.set(null);
            forgetDeviceDialog.set(null);
            conversationDialog.set(false);
        },
        [machineId]
    );

    return (
        <>
            {machineId !== null && <HomeRoutines endpointId={machineId} />}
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
