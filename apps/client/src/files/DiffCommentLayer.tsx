import { Button, ButtonGroup, Icon, Menu } from '@adecore/ui';
import clsx from 'clsx';
import { MessageSquarePlus } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useStore } from 'zustand';
import { lineRangeLabel } from '@/chat-offer/selection-to-chat';
import { CommentCard, CommentFrame, LINE_CHIP } from '@/editor-ai/CommentCard';
import { COMMENT_ACTION, type CommentPane, type DiffCommentView } from '@/files/diff-comment-view';
import { cancelComment, NO_COMMENTS, saveComment, useDiffReviews, type DiffComment } from '@/files/diff-comments';
import { basenameOf } from '@/paths/file-path';

function DiffCommentCard({ review, comment, startLine, onDone }: { review: string; comment: DiffComment; startLine: number; onDone(): void }) {
    const { t } = useTranslation('panels');
    const patch = useDiffReviews((state) => state.patch);
    const remove = useDiffReviews((state) => state.remove);
    const lines = lineRangeLabel(basenameOf(comment.path), startLine, startLine + comment.endLine - comment.startLine);
    const label = comment.side === 'old' ? t('diff.comment.before', { label: lines }) : lines;

    if (comment.draft !== null) {
        return (
            <CommentCard
                label={t('diff.comment.label', { label })}
                placeholder={t('diff.comment.placeholder')}
                note={label}
                submitLabel={comment.text === '' ? t('diff.comment.add') : t('common:action.save')}
                text={comment.draft}
                onText={(draft) => patch(review, comment.id, { draft })}
                onSubmit={() => {
                    if (saveComment(review, comment)) {
                        onDone();
                    }
                }}
                onCancel={() => {
                    cancelComment(review, comment);
                    onDone();
                }}
            />
        );
    }

    return (
        <CommentFrame>
            <p className="min-h-0 grow overflow-y-auto text-sm leading-5 break-words whitespace-pre-wrap select-text">{comment.text}</p>
            <div className="flex items-center gap-1.5">
                <span className="min-w-0 grow truncate text-text-muted">{label}</span>
                <ButtonGroup>
                    <Button size="xs" onClick={() => patch(review, comment.id, { draft: comment.text })}>
                        {t('common:action.edit')}
                    </Button>
                    <Button size="xs" onClick={() => remove(review, [comment.id])}>
                        {t('common:action.remove')}
                    </Button>
                </ButtonGroup>
            </div>
        </CommentFrame>
    );
}

/* The button after the line a comment would go on. */
function CommentAction({ comments, pane }: { comments: DiffCommentView; pane: CommentPane }) {
    const { t } = useTranslation('panels');
    const container = useSyncExternalStore(
        (listener) => pane.actions.subscribe(listener),
        () => pane.actions.container(COMMENT_ACTION)
    );

    return container === undefined
        ? null
        : createPortal(
              <button type="button" className={clsx(LINE_CHIP, 'bg-surface-hover text-text hover:bg-border')} onClick={() => comments.commentHere()}>
                  {t('diff.comment.action')}
              </button>,
              container
          );
}

/* The cards and the button of the comments on a diff, in the elements its editors hand out. */
export function DiffCommentLayer({ comments }: { comments: DiffCommentView }) {
    const { review, panes, cards, starts } = useStore(comments.store);
    const all = useDiffReviews((state) => (review === null ? NO_COMMENTS : (state.reviews[review] ?? NO_COMMENTS)));

    return (
        <>
            {panes.map((pane) => (
                <CommentAction key={pane.id} comments={comments} pane={pane} />
            ))}
            {review !== null &&
                all.map((comment) => {
                    const container = cards.get(comment.id);

                    return container === undefined
                        ? null
                        : createPortal(
                              <DiffCommentCard
                                  review={review}
                                  comment={comment}
                                  startLine={starts.get(comment.id) ?? comment.startLine}
                                  onDone={() => comments.focus()}
                              />,
                              container,
                              comment.id
                          );
                })}
        </>
    );
}

/* The row of a diff's menu that comments on the line under the pointer or the caret; nothing before either was on one. */
export function DiffCommentMenuItem({ comments }: { comments: DiffCommentView }) {
    const { t } = useTranslation('panels');
    const line = useStore(comments.store, (state) => state.line);

    return line === null ? null : (
        <>
            <Menu.Item onClick={() => comments.commentHere()}>
                <Icon icon={MessageSquarePlus} size={14} /> {t('diff.comment.onLine', { line })}
            </Menu.Item>
            <Menu.Separator />
        </>
    );
}
