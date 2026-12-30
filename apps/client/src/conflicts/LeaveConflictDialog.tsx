import { PromptDialog } from '@adecore/ui';
import { LogOut, Trash } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useLeaveConflict } from '@/project/leave-conflict';

/* Asked while the project on screen holds edits that cannot save until its conflict is resolved, and before a project with unsaved work is deleted. */
export function LeaveConflictDialog() {
    const { t } = useTranslation(['shell', 'common']);
    const answer = useLeaveConflict((s) => s.answer);
    const deleting = useLeaveConflict((s) => s.deleting);

    return (
        <PromptDialog
            open={answer !== null}
            title={deleting === null ? t('leaveConflict.title') : t('unsavedWork.title', { name: deleting.name })}
            description={deleting === null ? t('leaveConflict.description') : deleting.lost}
            confirmLabel={deleting === null ? t('leaveConflict.confirm') : t('unsavedWork.confirm')}
            confirmIcon={deleting === null ? LogOut : Trash}
            danger
            onConfirm={() => answer?.(true)}
            onOpenChange={() => answer?.(false)}
        />
    );
}
