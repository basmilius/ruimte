import { Button } from '@adecore/ui';
import { storedPathOf } from '@ruimte/contracts';
import i18next from 'i18next';
import { useTranslation } from 'react-i18next';
import { useWorktreeOf, useWorktreeSets } from '@/controllers/worktrees';
import { commentsMessage, NO_COMMENTS, sendable, useDiffReviews, type DiffComment } from '@/files/diff-comments';
import { chooserChats, type ChooserChat } from '@/language/chat-chooser';
import { offerSelection, sendOffer, type SelectionOffer } from '@/language/selection-to-chat';
import { isUnderFolder } from '@/paths/file-path';
import { useProjectSource } from '@/project/project-source';
import { useEndpointId } from '@/state/current-endpoint';
import { useProject } from '@/state/project';
import { useToasts } from '@/state/toasts';
import { useOptionalConnection } from '@/workspace/context';
import { worktreeOfPath } from '@/worktree-rules/worktree-rows';
import { setOfPath } from '@/worktree-rules/worktree-sets';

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
 * The chat of a worktree: the one it was made for, else the only one that works in it. The machine names no chat
 * for a worktree a person made, such as the one of New chat in worktree.
 */
function useWorktreeChat(cwd: string): ChooserChat | null {
    const worktree = useWorktreeOf(cwd);
    const source = useProjectSource();

    if (worktree === null) {
        return null;
    }

    const inside = chooserChats(source.views, source.nodesOf).filter((chat) => chat.id === worktree.nodeId || worktreeOfPath([worktree], chat.cwd) !== null);

    return inside.find((chat) => chat.id === worktree.nodeId) ?? (inside.length === 1 ? inside[0]! : null);
}

/*
 * Where a new chat for the diff works: in the checkout when that is in the project folder or one of its worktrees. A
 * repository a person added outside the project is only granted to an agent, so there it is the project folder.
 */
function useNewChatFolder(cwd: string, folder: string | null): string {
    const connection = useOptionalConnection();
    const inProject = folder === null || cwd === folder || isUnderFolder(cwd, folder);
    const worktree = useWorktreeOf(cwd);
    const sets = useWorktreeSets(inProject ? null : (connection?.transport ?? null), useEndpointId(), folder);

    return inProject || worktree !== null ? cwd : (setOfPath(sets, cwd)?.path ?? folder);
}

/*
 * The chat of the worktree gets the comments, and any chat a person picks. Like every text for a chat they go to
 * its prompt as one message, and the person sends it.
 */
function WaitingComments({ review, cwd, commit, comments }: DiffCommentBarProps & { comments: readonly DiffComment[] }) {
    const { t } = useTranslation('panels');
    const folder = useProject((state) => state.current?.folder ?? null);
    const chat = useWorktreeChat(cwd);
    const newChatFolder = useNewChatFolder(cwd, folder);
    const files = new Set(comments.map((comment) => comment.path)).size;

    const offer: SelectionOffer = {
        block: commentsMessage(comments, { folder: cwd === folder ? null : storedPathOf(folder, cwd), commit }),
        label: t('diff.comment.name', { count: comments.length }),
        source: { folder: newChatFolder },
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
            {chat !== null && <span className="min-w-0 truncate text-xs text-text-muted">{t('diff.comment.goesTo', { chat: chat.title })}</span>}
            <span className="grow" />
            <Button size="xs" onClick={() => removeAll(review, comments)}>
                {t('diff.comment.removeAll')}
            </Button>
            <Button size="xs" variant={chat !== null ? 'secondary' : 'primary'} onClick={(event) => choose(event.currentTarget)}>
                {chat !== null ? t('diff.comment.otherChat') : t('diff.comment.chooseChat')}
            </Button>
            {chat !== null && (
                <Button size="xs" variant="primary" onClick={() => sendOffer(chat.id, offer)}>
                    {t('file.review.addToDraft')}
                </Button>
            )}
        </div>
    );
}
