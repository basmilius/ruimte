import type { HomeDeviceEntry, HomeState } from '@ruimte/contracts';
import i18next from 'i18next';
import { createDialogState } from '@/registry/dialog-state';
import { useToasts } from '@/state/toasts';
import { useWindow } from '@/workspace/window';
import { homeErrorOf } from './home-errors';
import { hasPage, homePageOf, takeHome } from './pages';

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
    if ((await takeHome(endpointId, device.id, baseRev)) === 'taken') {
        takeOverDialog.set(null);

        return;
    }

    // Whoever went on to a project meanwhile sees no Home to ask about, and an open dialog would hold its keys.
    if (useWindow.getState().content.kind !== 'start') {
        return;
    }

    takeOverDialog.set({ endpointId, device, baseRev: homePageOf(endpointId)?.document.rev ?? baseRev, changed: true });
}

/* An empty page has nothing to lose, so it is replaced at once. */
export function takeOver(endpointId: string, state: HomeState, device: HomeDeviceEntry): void {
    const ask: TakeOver = { endpointId, device, baseRev: state.document.rev, changed: false };

    if (hasPage(state)) {
        takeOverDialog.set(ask);

        return;
    }

    settleTakeOver(ask).catch((e: unknown) =>
        useToasts.getState().show({ kind: 'error', title: i18next.t('home:take.failed', { device: device.name }), description: homeErrorOf(e) })
    );
}
