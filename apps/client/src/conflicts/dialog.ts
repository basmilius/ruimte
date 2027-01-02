import { lazyDialog } from '@adecore/ui';
import { conflictsDialog } from '@/registry/conflicts-dialog';
import type { DialogContribution } from '@/registry/dialogs';

const ConflictOverlay = lazyDialog(
    () => import('@/conflicts/ConflictOverlay'),
    'ConflictOverlay',
    conflictsDialog.store,
    (state) => state.request !== null
);

export const CONFLICT_DIALOGS: readonly DialogContribution[] = [{ id: 'conflicts', surface: 'conflicts', component: ConflictOverlay }];
