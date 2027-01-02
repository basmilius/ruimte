import { PromptDialog } from '@adecore/ui';
import { LogOut, Trash } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useLeaveConflict } from '@/project/leave-conflict';

/* Asked while edits cannot be saved: the project on screen has an open conflict or its last save failed, or a project with unsaved work is deleted. */
export function LeaveConflictDialog() {
    const { t } = useTranslation('shell');
    const answer = useLeaveConflict((s) => s.answer);
    const reason = useLeaveConflict((s) => s.reason);
    const deleting = typeof reason === 'object';

    const words = deleting
        ? { title: t('unsavedWork.title', { name: reason.name }), description: reason.lost, confirmLabel: t('unsavedWork.confirm') }
        : reason === 'unsaved'
          ? {
                title: t('machineLost.leaveUnsaved.title'),
                description: t('machineLost.leaveUnsaved.description'),
                confirmLabel: t('machineLost.leaveUnsaved.confirm')
            }
          : { title: t('leaveConflict.title'), description: t('leaveConflict.description'), confirmLabel: t('leaveConflict.confirm') };

    return (
        <PromptDialog
            open={answer !== null}
            {...words}
            confirmIcon={deleting ? Trash : LogOut}
            danger
            onConfirm={() => answer?.(true)}
            onOpenChange={() => answer?.(false)}
        />
    );
}
