import { PromptDialog } from '@adecore/ui';
import { LogOut } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useLeaveConflict } from '@/project/leave-conflict';

/* Asked while the project on screen holds edits that cannot be saved: its conflict is still open, or their last save failed. */
export function LeaveConflictDialog() {
    const { t } = useTranslation('shell');
    const answer = useLeaveConflict((s) => s.answer);
    const unsaved = useLeaveConflict((s) => s.reason === 'unsaved');

    return (
        <PromptDialog
            open={answer !== null}
            title={unsaved ? t('machineLost.leaveUnsaved.title') : t('leaveConflict.title')}
            description={unsaved ? t('machineLost.leaveUnsaved.description') : t('leaveConflict.description')}
            confirmLabel={unsaved ? t('machineLost.leaveUnsaved.confirm') : t('leaveConflict.confirm')}
            confirmIcon={LogOut}
            danger
            onConfirm={() => answer?.(true)}
            onOpenChange={() => answer?.(false)}
        />
    );
}
