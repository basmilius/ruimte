import { lazyDialog } from '@adecore/ui';
import { useBranchCompare } from '@/files/branch-compare';
import { DiscardEditsDialog } from '@/files/DiscardEditsDialog';
import type { DialogContribution } from '@/registry/dialogs';
import { useUnsavedClose } from '@/state/unsaved-close';
import { useFileChoice } from '@/surface/panels/file-links';

const BranchCompareDialog = lazyDialog(
    () => import('@/files/BranchCompareDialog'),
    'BranchCompareDialog',
    useBranchCompare,
    (s) => s.request !== null
);

const FileChoiceDialog = lazyDialog(
    () => import('@/files/FileChoiceDialog'),
    'FileChoiceDialog',
    useFileChoice,
    (s) => s.choice !== null
);

const UnsavedCloseDialog = lazyDialog(
    () => import('@/files/UnsavedCloseDialog'),
    'UnsavedCloseDialog',
    useUnsavedClose,
    (s) => s.pending !== null
);

/* Of the window and not of a workspace: text of a project that was left is asked about on Home too. */
export const UNSAVED_CLOSE_DIALOG: DialogContribution = { id: 'unsaved-close', surface: 'dialog', component: UnsavedCloseDialog };

export const FILE_DIALOGS: readonly DialogContribution[] = [
    { id: 'discard-edits', surface: 'dialog', component: DiscardEditsDialog },
    { id: 'branch-compare', surface: 'dialog', component: BranchCompareDialog },
    { id: 'file-choice', surface: 'dialog', component: FileChoiceDialog }
];
