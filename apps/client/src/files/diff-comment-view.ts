import type { Editor } from '@adecore/editor';
import { LineActionHost, type DiffSource, type DiffSourceSide } from '@adecore/editor-react';
import { diffDocument, diffSplit, parsePatch, type DiffDisplay, type DiffDocument } from '@adecore/merge';
import { createStore, type StoreApi } from 'zustand';
import { commentedLines, commentRow, currentStart, levelWith, paneDisplay, unfoldedIn, type Unfolded } from '@/files/diff-comment-rows';
import { commentsOf, useDiffReviews, type DiffComment } from '@/files/diff-comments';

const OWNER = 'diff-comments';
export const COMMENT_ACTION = 'comment';

/* Fixed, so the other pane of a split diff can leave exactly as much room; a longer comment scrolls in its card. */
const CARD_PX = 112;

export interface ShownDiff {
    readonly review: string;
    /* Relative to the checkout. */
    readonly path: string;
    readonly diff: string;
    readonly oldText?: string;
    readonly newText?: string;
    readonly ignoreWhitespace: boolean;
}

export interface CommentPane {
    readonly id: number;
    readonly editor: Editor;
    readonly side?: DiffSourceSide;
    readonly actions: LineActionHost;
}

interface CommentViewState {
    /* The review the diff on screen belongs to; null until it was read. */
    readonly review: string | null;
    readonly panes: readonly CommentPane[];
    /* The elements the editors draw the cards in, by the comment's id. */
    readonly cards: ReadonlyMap<string, HTMLElement>;
    /* The line a comment would go on, as its pane numbers it: the one under the pointer or the caret, whichever moved last. */
    readonly line: number | null;
}

interface Drawn {
    readonly document: DiffDocument;
    readonly displays: ReadonlyMap<CommentPane, DiffDisplay>;
}

function sameDiff(left: ShownDiff | null, right: ShownDiff): boolean {
    return (
        left !== null &&
        left.diff === right.diff &&
        left.oldText === right.oldText &&
        left.newText === right.newText &&
        left.ignoreWhitespace === right.ignoreWhitespace
    );
}

/* The comments of one diff on screen: which line a new one goes on, and the cards under the lines in every pane. */
export class DiffCommentView {
    readonly store: StoreApi<CommentViewState> = createStore<CommentViewState>(() => ({ review: null, panes: [], cards: new Map(), line: null }));
    private shown: ShownDiff | null = null;
    private document: DiffDocument | null = null;
    private unfolded: Unfolded = new Map();
    private drawn: Drawn | null = null;
    private spot: { pane: CommentPane; line: number } | null = null;
    private panesMade = 0;

    constructor() {
        this.attach = this.attach.bind(this);
    }

    /* Draws for as long as the diff is on screen; returns what stops it. */
    watch(): () => void {
        return useDiffReviews.subscribe((state, before) => {
            const review = this.shown?.review;

            if (review !== undefined && state.reviews[review] !== before.reviews[review]) {
                this.draw();
            }
        });
    }

    show(next: ShownDiff): void {
        if (!sameDiff(this.shown, next)) {
            this.document = null;
            this.unfolded = new Map();
        }

        this.shown = next;
        this.store.setState({ review: next.review });
        this.read();
    }

    attach(source: DiffSource): () => void {
        const { editor, side } = source;
        const pane: CommentPane = { id: ++this.panesMade, editor, side, actions: new LineActionHost(editor, OWNER) };

        const stops = [
            editor.onTextChange(() => this.read()),
            editor.onHover((hover) => {
                // Off the text the line stays, so the pointer can travel to the button after it.
                if (hover !== null) {
                    this.point(pane, hover.position.line);
                }
            }),
            editor.onCaret((position) => {
                if (editor.hasFocus?.()) {
                    this.point(pane, position.line);
                }
            })
        ];

        this.store.setState({ panes: [...this.store.getState().panes, pane] });
        this.read();

        return () => {
            for (const stop of stops) {
                stop();
            }

            if (this.spot?.pane === pane) {
                this.point(null);
            }

            editor.setWidgets([], OWNER);
            this.store.setState({ panes: this.store.getState().panes.filter((entry) => entry !== pane) });
            this.read();
        };
    }

    /* Opens a card on the selected lines when the line pointed at is one of them, else on that line alone. */
    commentHere(): void {
        const display = this.spot === null ? undefined : this.drawn?.displays.get(this.spot.pane);

        if (this.spot === null || display === undefined || this.shown === null) {
            return;
        }

        const { pane, line } = this.spot;
        const { start, end } = pane.editor.getSelection();
        // A selection that ends at the start of a line did not take that line.
        const last = end.character === 0 && end.line > start.line ? end.line - 1 : end.line;
        const selected = line >= start.line && line <= end.line;
        const commented = commentedLines(display, selected ? start.line : line, selected ? last : line);

        if (commented !== null) {
            useDiffReviews.getState().open(this.shown.review, { ...commented, path: this.shown.path });
        }
    }

    /* Hands the keyboard back to the diff once a card closed. */
    focus(): void {
        (this.spot?.pane ?? this.store.getState().panes[0])?.editor.focus();
    }

    private point(pane: CommentPane | null, line = 0): void {
        const row = pane === null ? undefined : this.drawn?.displays.get(pane)?.rows[line];
        const number = (row?.new ?? row?.old)?.number;

        this.spot = pane === null || number === undefined ? null : { pane, line };
        this.store.setState({ line: number ?? null });

        for (const each of this.store.getState().panes) {
            each.actions.set(this.spot?.pane === each ? [{ id: COMMENT_ACTION, line }] : []);
        }
    }

    /* Works out again which line of the panes is which line of the file, and draws the comments on it. */
    private read(): void {
        const { panes } = this.store.getState();

        if (this.shown === null || panes.length === 0) {
            this.drawn = null;

            return;
        }

        const { diff, oldText, newText, ignoreWhitespace } = this.shown;
        const contents = oldText === undefined || newText === undefined ? undefined : { old: oldText, new: newText };
        this.document ??= diffDocument(parsePatch(diff), contents, ignoreWhitespace);

        const document = this.document;
        const unfolded = unfoldedIn(
            document,
            this.unfolded,
            panes.map((pane) => ({ side: pane.side, lines: pane.editor.getText().split('\n') }))
        );

        this.point(null);

        // The panes take a new diff before this does and one after the other, so the cards wait where they are.
        if (unfolded === null) {
            this.drawn = null;

            return;
        }

        this.unfolded = unfolded;
        this.drawn = { document, displays: new Map(panes.map((pane) => [pane, paneDisplay(document, unfolded, pane.side)])) };
        this.draw();
    }

    private draw(): void {
        if (this.shown === null || this.drawn === null) {
            return;
        }

        const { review, path } = this.shown;
        const { document, displays } = this.drawn;
        const { panes } = this.store.getState();
        const comments = commentsOf(review).filter((comment) => comment.path === path);
        const aligned = comments.length > 0 && panes.length > 1 ? diffSplit(document, this.unfolded).aligned : [];
        const rows = new Map<CommentPane, Parameters<Editor['setWidgets']>[0][number][]>(panes.map((pane) => [pane, []]));
        const moved: { comment: DiffComment; by: number }[] = [];

        for (const comment of comments) {
            const home = panes.find((pane) => pane.side === undefined || pane.side === comment.side);
            const display = home === undefined ? undefined : displays.get(home);

            if (home === undefined || display === undefined) {
                continue;
            }

            const start = currentStart(document, display, comment);
            const by = start === null ? 0 : start - comment.startLine;
            const line = commentRow(display, comment.side, comment.endLine + by);

            if (by !== 0) {
                moved.push({ comment, by });
            }

            for (const pane of panes) {
                rows.get(pane)!.push(
                    pane === home
                        ? { id: comment.id, line, placement: 'below', height: CARD_PX, fixed: true, render: (element) => this.hold(comment.id, element) }
                        : { id: `${comment.id}:room`, ...levelWith(aligned, comment.side, line), height: CARD_PX, fixed: true, render: () => undefined }
                );
            }
        }

        for (const [pane, widgets] of rows) {
            pane.editor.setWidgets(widgets, OWNER);
        }

        const kept = new Set(comments.map((comment) => comment.id));
        this.store.setState({ cards: new Map([...this.store.getState().cards].filter(([id]) => kept.has(id))) });

        // The message names the lines as they are now, also when an agent wrote above them in the meantime.
        for (const { comment, by } of moved) {
            useDiffReviews.getState().patch(review, comment.id, { startLine: comment.startLine + by, endLine: comment.endLine + by });
        }
    }

    private hold(id: string, element: HTMLElement): void {
        this.store.setState({ cards: new Map(this.store.getState().cards).set(id, element) });
    }
}
