import { lazyDialog } from '@adecore/ui';
import { LayoutDialog } from '@/canvas/LayoutDialog';
import { moveToDialog } from '@/canvas/move-to';
import { createFlagState } from '@/registry/dialog-state';
import type { DialogContribution } from '@/registry/dialogs';

export const layoutDialog = createFlagState();

const MoveToDialog = lazyDialog(
    () => import('@/canvas/MoveToDialog'),
    'MoveToDialog',
    moveToDialog.store,
    (s) => s.request !== null
);

export const CANVAS_DIALOGS: readonly DialogContribution[] = [
    { id: 'canvas-layout', surface: 'dialog', component: LayoutDialog },
    { id: 'canvas-move-to', surface: 'dialog', component: MoveToDialog }
];
