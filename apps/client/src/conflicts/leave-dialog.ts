import { lazyDialog } from '@adecore/ui';
import { useLeaveConflict } from '@/project/leave-conflict';
import type { DialogContribution } from '@/registry/dialogs';

const LeaveConflictDialog = lazyDialog(
    () => import('@/conflicts/LeaveConflictDialog'),
    'LeaveConflictDialog',
    useLeaveConflict,
    (state) => state.answer !== null
);

/* Of the window, since a project is deleted from Home too. */
export const LEAVE_DIALOGS: readonly DialogContribution[] = [{ id: 'conflict-leave', surface: 'dialog', component: LeaveConflictDialog }];
