import { lazyDialog } from '@adecore/ui';
import { computerPictureDialog } from '@/computer/picture-dialog';
import type { DialogContribution } from '@/registry/dialogs';

const ComputerPictureDialog = lazyDialog(
    () => import('@/computer/ComputerPictureDialog'),
    'ComputerPictureDialog',
    computerPictureDialog.store,
    (state) => state.request !== null
);

export const COMPUTER_DIALOGS: readonly DialogContribution[] = [{ id: 'computer-picture', surface: 'dialog', component: ComputerPictureDialog }];
