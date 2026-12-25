import { Button } from '@adecore/ui';
import { storedPathOf } from '@ruimte/contracts';
import i18next from 'i18next';
import { useTranslation } from 'react-i18next';
import { useWorktreeOf } from '@/controllers/worktrees';
import { useChatIdentity } from '@/editor-ai/use-chat-identity';
import { commentsMessage, NO_COMMENTS, sendable, useDiffReviews, type DiffComment } from '@/files/diff-comments';
import { offerSelection, sendOffer, type SelectionOffer } from '@/language/selection-to-chat';
import { useProject } from '@/state/project';
import { useToasts } from '@/state/toasts';

interface DiffCommentBarProps {
    review: string;
    /* The checkout the diff is of. */
    cwd: string;
    commit?: string;
}

function removeAll(review: string, comments: readonly DiffComment[]): void {
    useDiffReviews.getState().remove(
        review,
        comments.map((comment) => comment.id)
    );
    useToasts.getState().show({
        kind: 'success',
        title: i18next.t('panels:diff.comment.removed', { count: comments.length }),
        action: { label: i18next.t('common:action.undo'), run: () => useDiffReviews.getState().add(review, comments) }
    });
}

/* The comments of a review that wait to be sent, over every diff they are on. Nothing at all while there are none. */
export function DiffCommentBar({ review, cwd, commit }: DiffCommentBarProps) {
    const comments = sendable(useDiffReviews((state) => state.reviews[review] ?? NO_COMMENTS));

    return comments.length === 0 ? null : <WaitingComments review={review} cwd={cwd} commit={commit} comments={comments} />;
}

/*
 * The chat the worktree was made for gets the comments, and any chat a person picks. Like every text for a chat
 * they go to its prompt as one message, and the person sends it.
 */
function WaitingComments({ review, cwd, commit, comments }: DiffCommentBarProps & { comments: readonly DiffComment[] }) {
    const { t } = useTranslation('panels');
    const folder = useProject((state) => state.current?.folder ?? null);
    const owner = useWorktreeOf(cwd)?.nodeId ?? null;
    const chat = useChatIdentity(owner ?? '');
    const files = new Set(comments.map((comment) => comment.path)).size;

    const offer: SelectionOffer = {
        block: commentsMessage(comments, { folder: cwd === folder ? null : storedPathOf(folder, cwd), commit }),
        label: t('diff.comment.name', { count: comments.length }),
        source: { folder: cwd },
        onSent: () =>
            useDiffReviews.getState().remove(
                review,
                comments.map((comment) => comment.id)
            )
    };

    const choose = (button: HTMLElement): void => {
        const { left, bottom } = button.getBoundingClientRect();
        offerSelection(offer, { x: left, y: bottom });
    };

    return (
        <div
            className="flex min-h-9.5 shrink-0 flex-wrap items-center gap-2 border-b border-border bg-surface py-1.5 pr-2.5 pl-4 text-sm text-text"
            role="status"
        >
            <span className="min-w-0 truncate">
                {files === 1 ? t('diff.comment.waiting', { count: comments.length }) : t('diff.comment.waitingFiles', { count: comments.length, files })}
            </span>
            {chat.exists && <span className="min-w-0 truncate text-xs text-text-muted">{t('diff.comment.goesTo', { chat: chat.title ?? '' })}</span>}
            <span className="grow" />
            <Button size="xs" onClick={() => removeAll(review, comments)}>
                {t('diff.comment.removeAll')}
            </Button>
            <Button size="xs" variant={chat.exists ? 'secondary' : 'primary'} onClick={(event) => choose(event.currentTarget)}>
                {chat.exists ? t('diff.comment.otherChat') : t('diff.comment.chooseChat')}
            </Button>
            {owner !== null && chat.exists && (
                <Button size="xs" variant="primary" onClick={() => sendOffer(owner, offer)}>
                    {t('file.review.addToDraft')}
                </Button>
            )}
        </div>
    );
}
