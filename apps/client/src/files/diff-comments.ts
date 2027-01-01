import { create } from 'zustand';
import { lineRangeLabel, selectionBlock } from '@/chat-offer/selection-to-chat';
import type { CommentedLines } from '@/files/diff-comment-rows';
import { endpointKey } from '@/state/keys';

/* A comment a person put on lines of a diff, waiting to go to a chat with the others of its review. */
export interface DiffComment extends CommentedLines {
    readonly id: string;
    /* Relative to the checkout, as the diff names it. */
    readonly path: string;
    /* What goes to the chat; empty until the person adds the comment. */
    readonly text: string;
    /* What is being typed, or null while the card is closed. */
    readonly draft: string | null;
}

interface DiffCommentStore {
    /* By `reviewKeyOf`. In memory only: a comment waits for as long as this window does. */
    reviews: Readonly<Record<string, readonly DiffComment[]>>;
    /* Opens a card for a new comment, and takes away another one nothing was typed in. */
    open(review: string, comment: CommentedLines & { path: string }): void;
    patch(review: string, id: string, patch: Partial<DiffComment>): void;
    add(review: string, comments: readonly DiffComment[]): void;
    remove(review: string, ids: readonly string[]): void;
}

export const NO_COMMENTS: readonly DiffComment[] = [];

/*
 * One review per checkout, whichever of its files or scopes a diff shows, since the next change opens in the tab
 * of the one before. A commit is a review of its own, because its lines are not those of the checkout.
 */
export function reviewKeyOf(endpointId: string, cwd: string, commit: string | undefined): string {
    return endpointKey(endpointId, JSON.stringify([cwd, commit ?? null]));
}

export const useDiffReviews = create<DiffCommentStore>((set, get) => {
    const change = (review: string, run: (comments: readonly DiffComment[]) => readonly DiffComment[]): void => {
        const { [review]: current = NO_COMMENTS, ...rest } = get().reviews;
        const next = run(current);
        set({ reviews: next.length === 0 ? rest : { ...rest, [review]: next } });
    };

    return {
        reviews: {},
        open(review, comment) {
            change(review, (comments) => [
                ...comments.filter((entry) => entry.text !== '' || (entry.draft ?? '').trim() !== ''),
                { ...comment, id: crypto.randomUUID(), text: '', draft: '' }
            ]);
        },
        patch(review, id, patch) {
            change(review, (comments) => comments.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)));
        },
        add(review, comments) {
            change(review, (current) => [...current, ...comments]);
        },
        remove(review, ids) {
            change(review, (comments) => comments.filter((entry) => !ids.includes(entry.id)));
        }
    };
});

export function commentsOf(review: string): readonly DiffComment[] {
    return useDiffReviews.getState().reviews[review] ?? NO_COMMENTS;
}

/* The comments a send takes along, with an edit under way; one written for the first time stays behind until it is added. */
export function sendable(comments: readonly DiffComment[]): readonly DiffComment[] {
    return comments.filter((comment) => comment.text !== '').map((comment) => ({ ...comment, text: comment.draft?.trim() || comment.text, draft: null }));
}

/* False for a card with nothing in it, which stays open. */
export function saveComment(review: string, comment: DiffComment): boolean {
    const text = comment.draft?.trim() ?? '';

    if (text === '') {
        return false;
    }

    useDiffReviews.getState().patch(review, comment.id, { text, draft: null });

    return true;
}

/* Closes the card as it was, which for a comment that was never added is not there at all. */
export function cancelComment(review: string, comment: DiffComment): void {
    if (comment.text === '') {
        useDiffReviews.getState().remove(review, [comment.id]);
    } else {
        useDiffReviews.getState().patch(review, comment.id, { draft: null });
    }
}

function commentBlock(comment: DiffComment): string {
    const label = lineRangeLabel(comment.path, comment.startLine, comment.endLine);
    const heading = comment.side === 'old' ? `${label} (before the change)` : label;
    const lines = comment.patch ?? comment.lines;

    return `${selectionBlock(heading, lines.join('\n'), comment.patch === undefined ? null : 'diff')}\n${comment.text}`;
}

/*
 * Every comment of a review as one message, file by file in the order of the lines. `folder` is the checkout the
 * paths count from, null for the project's own folder, which a chat needs no word about.
 */
export function commentsMessage(comments: readonly DiffComment[], from: { folder: string | null; commit?: string }): string {
    const paths = [...new Set(comments.map((comment) => comment.path))];
    const sorted = paths.flatMap((path) => comments.filter((comment) => comment.path === path).sort((left, right) => left.startLine - right.startLine));
    const place = from.folder === null ? '' : ` in ${from.folder}`;
    // The files may have moved on since, while a commit never does.
    const heading =
        from.commit === undefined
            ? `Comments on the changes${place}. The line numbers are from when each comment was written, so go by the quoted code:`
            : `Comments on commit ${from.commit.slice(0, 12)}${place}:`;

    return [heading, ...sorted.map(commentBlock)].join('\n\n');
}
