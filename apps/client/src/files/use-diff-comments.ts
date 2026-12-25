import { useEffect, useState } from 'react';
import { DiffCommentView } from '@/files/diff-comment-view';

interface DiffTexts {
    readonly diff: string;
    readonly oldText?: string;
    readonly newText?: string;
}

/* The comments on the diff of one file; `attach` takes each pane as the diff mounts it. */
export function useDiffComments(review: string, path: string, texts: DiffTexts | null, ignoreWhitespace: boolean): DiffCommentView {
    const [comments] = useState(() => new DiffCommentView());
    const diff = texts?.diff;
    const oldText = texts?.oldText;
    const newText = texts?.newText;

    useEffect(() => comments.watch(), [comments]);

    // An effect of the parent runs after those of the diff, whose panes have the new text by then.
    useEffect(() => {
        if (diff !== undefined) {
            comments.show({ review, path, diff, oldText, newText, ignoreWhitespace });
        }
    }, [comments, review, path, diff, oldText, newText, ignoreWhitespace]);

    return comments;
}
