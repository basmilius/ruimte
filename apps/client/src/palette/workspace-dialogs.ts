import { lazyDialog } from '@adecore/ui';
import type { DialogContribution } from '@/registry/dialogs';
import { foundTextDialog } from '@/surface/found-text';

const FoundTextDialog = lazyDialog(
    () => import('@/palette/FoundTextDialog'),
    'FoundTextDialog',
    foundTextDialog.store,
    (state) => state.request !== null
);

export const PALETTE_WORKSPACE_DIALOGS: readonly DialogContribution[] = [{ id: 'found-text', surface: 'dialog', component: FoundTextDialog }];
