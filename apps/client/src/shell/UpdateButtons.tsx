import { IconButton } from '@adecore/ui';
import { ArrowDownToLine, RotateCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { desktop } from '@/desktop/bridge';
import { askMachineUpdateAgain } from '@/machine-ui/machine-update';
import { useUi } from '@/state/ui';
import { hasUpdate, useUpdates } from '@/state/updates';
import { useRestartPending } from './updates-shown';

export function UpdateButtons() {
    const restartPending = useRestartPending();

    return (
        <>
            <UpdateButton />
            {restartPending && <PendingRestartButton />}
        </>
    );
}

/* Only there when there is something to do about a new version, and green because it is good news
   rather than a warning. It opens About, which says what the state is and acts on it. */
function UpdateButton() {
    const { t } = useTranslation('shell');
    const state = useUpdates();

    if (!hasUpdate(state)) {
        return null;
    }

    const label = state.status === 'ready' ? t('toolbar.updateReady', { version: state.version ?? '' }).trim() : t('toolbar.updateOnTheWay');

    return (
        <IconButton
            icon={ArrowDownToLine}
            label={label}
            tooltipSide="left"
            className="text-positive hover:text-positive"
            onClick={() => useUi.getState().setSettings({ open: true, section: 'about' })}
        />
    );
}

/* While "When idle" waits, the machine still runs the old version. Orange, a warning rather than a fault, and it asks the question again with what runs now. */
function PendingRestartButton() {
    const { t } = useTranslation('shell');
    const machine = desktop()?.machine;

    return (
        <IconButton
            icon={RotateCw}
            label={t('machineUpdate.pendingLine')}
            tooltipSide="left"
            className="text-status-needs-you hover:text-status-needs-you"
            onClick={() => void askMachineUpdateAgain(machine ? () => machine.stopPreview() : undefined)}
        />
    );
}
