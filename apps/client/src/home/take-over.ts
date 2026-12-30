import type { HomeDeviceEntry, HomeState } from '@ruimte/contracts';
import i18next from 'i18next';
import { createDialogState } from '@/registry/dialog-state';
import { useToasts } from '@/state/toasts';
import { homeErrorOf } from './home-errors';
import { homePageOf, mayLosePage, showsHomeOf, takeHome } from './pages';

export interface TakeOver {
    endpointId: string;
    device: HomeDeviceEntry;
    /* The page the person is asked about, by its revision. */
    baseRev: number;
    /* The page changed after they answered once. */
    changed: boolean;
}

export const takeOverDialog = createDialogState<TakeOver>();
export const forgetDeviceDialog = createDialogState<{ endpointId: string; device: HomeDeviceEntry }>();

/* Takes the page of the device in a question, and asks again when this device's page changed under it. */
export async function settleTakeOver({ endpointId, device, baseRev }: TakeOver): Promise<void> {
    const outcome = await takeHome(endpointId, device.id, baseRev);

    // Whoever went on to a project or to another machine meanwhile does not see the page this would ask about.
    if (!showsHomeOf(endpointId)) {
        return;
    }

    if (outcome === 'taken') {
        takeOverDialog.set(null);

        return;
    }

    takeOverDialog.set({ endpointId, device, baseRev: homePageOf(endpointId)?.document.rev ?? baseRev, changed: true });
}

/* An empty page has nothing to lose, so it is replaced at once. */
export function takeOver(endpointId: string, state: HomeState, device: HomeDeviceEntry): void {
    const ask: TakeOver = { endpointId, device, baseRev: state.document.rev, changed: false };

    if (mayLosePage(state)) {
        takeOverDialog.set(ask);

        return;
    }

    settleTakeOver(ask).catch((e: unknown) =>
        useToasts.getState().show({ kind: 'error', title: i18next.t('home:take.failed', { device: device.name }), description: homeErrorOf(e) })
    );
}
