import { afterEach, describe, expect, test } from 'bun:test';
import { cancelComment, commentsMessage, commentsOf, saveComment, sendable, useDiffReviews, type DiffComment } from './diff-comments';

const REVIEW = 'machine:review';
const LINES = { path: 'src/cart.ts', side: 'new', startLine: 3, endLine: 3, lines: ['fresh'], above: [], below: [] } as const;

function comment(patch: Partial<DiffComment> = {}): DiffComment {
    return { ...LINES, id: 'one', text: 'Rename this.', draft: null, ...patch };
}

afterEach(() => {
    useDiffReviews.setState({ reviews: {} });
});

describe('a review', () => {
    test('keeps one empty card at a time, and every card something was typed in', () => {
        const { open, patch } = useDiffReviews.getState();
        open(REVIEW, LINES);
        open(REVIEW, { ...LINES, startLine: 4, endLine: 4 });

        expect(commentsOf(REVIEW).map((entry) => entry.startLine)).toEqual([4]);

        patch(REVIEW, commentsOf(REVIEW)[0]!.id, { draft: 'half a th' });
        open(REVIEW, LINES);

        expect(commentsOf(REVIEW).map((entry) => entry.startLine)).toEqual([4, 3]);
    });

    test('Cancel takes a new comment away and leaves an added one as it was', () => {
        useDiffReviews.getState().add(REVIEW, [comment({ draft: 'Rename it back.' }), comment({ id: 'two', text: '', draft: 'never mind' })]);

        for (const entry of commentsOf(REVIEW)) {
            cancelComment(REVIEW, entry);
        }

        expect(commentsOf(REVIEW)).toEqual([comment()]);
    });

    test('a card with only white space is not added', () => {
        useDiffReviews.getState().add(REVIEW, [comment({ text: '', draft: '  \n' })]);

        expect(saveComment(REVIEW, commentsOf(REVIEW)[0]!)).toBe(false);
        expect(sendable(commentsOf(REVIEW))).toEqual([]);
    });

    test('a send takes an edit under way along', () => {
        expect(sendable([comment({ draft: 'Rename it back.' })])).toEqual([comment({ text: 'Rename it back.' })]);
    });
});

describe('the message of a review', () => {
    test('names each stretch with its lines, file by file and from top to bottom', () => {
        const message = commentsMessage(
            [
                comment({ startLine: 9, endLine: 10, lines: ['a', 'b'], text: 'Second.' }),
                comment({ path: 'readme.md', text: 'Last.' }),
                comment({ side: 'old', text: 'First.' }),
                comment({ startLine: 20, endLine: 21, patch: ['-was', '+is'], text: 'Third.' })
            ],
            { folder: null }
        );

        expect(message).toBe(
            [
                'Comments on the changes. The line numbers are from when each comment was written, so go by the quoted code:',
                'src/cart.ts:3 (before the change)\n```\nfresh\n```\nFirst.',
                'src/cart.ts:9-10\n```\na\nb\n```\nSecond.',
                'src/cart.ts:20-21\n```diff\n-was\n+is\n```\nThird.',
                'readme.md:3\n```\nfresh\n```\nLast.'
            ].join('\n\n')
        );
    });

    test('says which checkout or commit the lines are from', () => {
        const first = (from: Parameters<typeof commentsMessage>[1]): string => commentsMessage([comment()], from).split('\n')[0]!;

        expect(first({ folder: '/trees/cart' })).toBe(
            'Comments on the changes in /trees/cart. The line numbers are from when each comment was written, so go by the quoted code:'
        );
        expect(first({ folder: null, commit: 'a'.repeat(40) })).toBe('Comments on commit aaaaaaaaaaaa:');
    });
});
