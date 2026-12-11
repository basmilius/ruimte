import { PromptDialog } from '@adecore/ui';
import { MAX_TITLE_LENGTH } from '@ruimte/actions';
import { useTranslation } from 'react-i18next';
import { moveConsequencesOf, moveToDialog, runConfirmedMove, type MoveQuestion } from '@/canvas/move-to';

/*
 * Names a new canvas for a move, and says what the move takes from an agent or from teammates. It never
 * closes itself on Escape with anything made: the canvas comes with the move, in the same change.
 */
export function MoveToDialog() {
    const { t } = useTranslation(['canvas', 'common']);
    const question = moveToDialog.useRequest((request) => request);
    const naming = question !== null && question.target === null;

    const close = (): void => {
        question?.pending?.cancel();
        moveToDialog.close();
    };

    const confirm = async (value: string): Promise<void> => {
        if (question === null) {
            return;
        }

        const target = question.target ?? { newViewName: value };
        const name = question.target === null ? value : question.targetName;

        try {
            await runConfirmedMove(question, target, name);
        } catch (error) {
            // The refusal stays on screen as the reason, under the same question.
            moveToDialog.set(withoutPending(question));

            throw error;
        }

        // A second question (the project changed meanwhile) took this one's place and stays up.
        if (moveToDialog.get() === question) {
            moveToDialog.close();
        }
    };

    const count = question?.pick.ids.length ?? 0;
    const consequences = question?.consequences ?? [];

    return (
        <PromptDialog
            open={question !== null}
            title={naming ? t('move.newTitle', { count }) : t('move.confirmTitle', { count, view: question?.targetName ?? '' })}
            description={naming ? t('move.newDescription') : undefined}
            {...(naming ? { field: { ariaLabel: t('move.nameLabel'), initial: question.targetName, maxLength: MAX_TITLE_LENGTH } } : {})}
            confirmLabel={t('move.confirm')}
            onConfirm={confirm}
            onOpenChange={close}
        >
            {consequences.length > 0 && (
                <ul className="mt-3 flex list-disc flex-col gap-1 pl-5 text-sm text-text-muted">
                    {consequences.map((line) => (
                        <li key={line}>{line}</li>
                    ))}
                </ul>
            )}
        </PromptDialog>
    );
}

/* After a refusal the same question stands without the action's token, which the refusal used up. */
function withoutPending(question: MoveQuestion): MoveQuestion {
    if (question.pending === null) {
        return question;
    }

    const target = question.target ?? { newViewName: question.targetName };

    return { ...question, target, consequences: moveConsequencesOf(question.pick, target), pending: null };
}
