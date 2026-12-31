import { Button } from '@adecore/ui';
import { ConfirmDialog } from '@adecore/ui/settings';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { desktop } from '@/desktop/bridge';
import { useBackgroundServiceState } from '@/machine-ui/use-background-service';
import { useMachineLost } from '@/machine-ui/use-machine-lost';
import { nameOf } from '@/machines/machine-list';
import { offersMachineRestart } from '@/machines/machine-lost';
import { MachineCard } from '@/machines/MachineCard';
import { useMachineEntry } from '@/machines/use-machine-entry';
import { useEndpointId } from '@/state/current-endpoint';
import { auxWindowId } from '@/state/window-target';
import { pool } from '@/transport/index';
import { useEndpointConnection } from '@/transport/status';
import { leaveWorkspace, showStart } from '@/workspace/connections';

/*
 * Stands over the whole workspace while the machine of the open project does not answer, so no
 * sidebar or panel acts on a machine that is gone. Nothing of the workspace goes: the nodes keep
 * their sessions and threads, and the screen goes the moment the link is back. Opening another
 * project is a choice a person makes here, never something that happens.
 */
export function MachineLostScreen() {
    const { t } = useTranslation(['shell', 'common', 'settings']);
    const endpointId = useEndpointId();
    const connection = useEndpointConnection(endpointId);
    const lost = useMachineLost();
    const entry = useMachineEntry(endpointId);
    const [confirming, setConfirming] = useState(false);
    const [unsaved, setUnsaved] = useState(false);
    const service = desktop()?.backgroundService ?? null;
    const serviceState = useBackgroundServiceState();

    if (!lost) {
        return null;
    }
    const retrying = connection.status === 'connecting';
    const machine = nameOf(entry);
    return (
        <div className="fixed inset-0 z-40 grid place-items-center bg-surface" role="status" aria-live="polite">
            {/* The toolbar it covers is what drags the window, and the window stays movable. */}
            <div className="app-drag absolute inset-x-0 top-0 h-12" />
            <MachineCard
                machine={endpointId}
                line={retrying ? t('machineLost.retrying', { machine }) : (connection.failure ?? t('machineLost.silent', { machine }))}
                failed={!retrying}
            >
                {/* An auxiliary window never leaves its project and has no Home to pick another in. */}
                {auxWindowId() === null && (
                    <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                            void leaveWorkspace().then(showStart, () => setUnsaved(true));
                        }}
                    >
                        {t('machineLost.openAnother')}
                    </Button>
                )}
                <Button size="sm" variant="primary" disabled={retrying} onClick={() => pool.reconnect(endpointId)}>
                    {t('common:action.retry')}
                </Button>
                {offersMachineRestart(endpointId, connection, service, serviceState) && (
                    <Button size="sm" variant="secondary" onClick={() => setConfirming(true)}>
                        {t('machineLost.restart')}
                    </Button>
                )}
                <ConfirmDialog
                    open={confirming}
                    onOpenChange={setConfirming}
                    title={t('settings:backgroundService.confirmRestart.title')}
                    description={t('settings:backgroundService.confirmRestart.description')}
                    confirmLabel={t('settings:backgroundService.confirmRestart.action')}
                    onConfirm={async () => {
                        const next = await service?.restartNow?.();
                        if (next?.failure) {
                            throw new Error(next.failure);
                        }
                    }}
                />
                {/* Nothing can be saved or kept, and waiting for the machine is not the only way on. */}
                <ConfirmDialog
                    open={unsaved}
                    onOpenChange={setUnsaved}
                    title={t('machineLost.leaveUnsaved.title')}
                    description={t('machineLost.leaveUnsaved.description')}
                    confirmLabel={t('machineLost.leaveUnsaved.confirm')}
                    onConfirm={async () => showStart()}
                />
            </MachineCard>
        </div>
    );
}
