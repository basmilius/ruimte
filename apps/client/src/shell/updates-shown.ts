import { desktop } from '@/desktop/bridge';
import { showsPendingRestart } from '@/machine-ui/machine-update';
import { useBackgroundServiceState } from '@/machine-ui/use-background-service';
import { hasUpdate, useUpdates } from '@/state/updates';

export function useRestartPending(): boolean {
    const service = desktop()?.backgroundService ?? null;
    const state = useBackgroundServiceState();

    return service !== null && showsPendingRestart(state, service);
}

/* Whether an update of the app waits, or one of the machine that asks for a restart. */
export function useUpdatesShown(): boolean {
    const update = hasUpdate(useUpdates());

    return useRestartPending() || update;
}
