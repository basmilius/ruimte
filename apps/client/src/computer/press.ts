import type { ComputerControlAction } from '@ruimte/contracts';
import i18next from 'i18next';
import { perform } from '@/action-port/perform';
import { toastFailure } from '@/state/toasts';

/* A person's press on the agent of one chat or terminal. */
export function pressComputer(endpointId: string, nodeId: string, action: ComputerControlAction): void {
    perform('computer.control', { endpointId, action, nodeId }).catch((error: unknown) => toastFailure(i18next.t('computer:indicator.failed'), error));
}
