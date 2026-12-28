import { lazyDialog } from '@adecore/ui';
import { foundTextDialog } from '@/palette/found-text';
import type { DialogContribution } from '@/registry/dialogs';

const FoundTextDialog = lazyDialog(
    () => import('@/palette/FoundTextDialog'),
    'FoundTextDialog',
    foundTextDialog.store,
    (state) => state.request !== null
);

export const PALETTE_WORKSPACE_DIALOGS: readonly DialogContribution[] = [{ id: 'found-text', surface: 'dialog', component: FoundTextDialog }];
