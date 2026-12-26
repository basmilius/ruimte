import { afterEach, describe, expect, test } from 'bun:test';
import { ReviewGroup } from '@adecore/editor-react';
import { ManualTimers } from '@adecore/editor-react/testing';
import { type FakeEditor, FakeEditorEngine } from '@adecore/editor/fake';
import type { ProvenanceReadResult, ProvenanceReviewState, ProvenanceRun } from '@ruimte/contracts';
import { agentReviewOf } from '@/language/agent-review-registry';
import { useReviewFocus } from '@/state/review-focus';
import { AgentChanges } from './agent-changes';
import { AgentReview, commentRowId, revertNote } from './agent-review';

const DISK = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'].join('\n') + '\n';

function run(id: string, start: number, end: number, extra: Partial<ProvenanceRun> = {}): ProvenanceRun {
    return {
        id,
        chatId: 'chat-a',
        turnId: 'turn-1',
        turn: 4,
        provider: 'claude',
        at: 1_000,
        promptExcerpt: '',
        start,
        end,
        before: ['old'],
        review: 'pending',
        via: 'tool',
        ...extra
    };
}

async function flush(): Promise<void> {
    for (let turn = 0; turn < 30; turn++) {
        await Promise.resolve();
    }
}

interface Setup {
    editor: FakeEditor;
    changes: AgentChanges;
    review: AgentReview;
    timers: ManualTimers;
    marked: Array<{ ids: readonly string[]; state: ProvenanceReviewState }>;
    offered: Array<{ chatId: string; text: string }>;
    focused: string[];
    daemon: { runs: ProvenanceRun[] };
    failMark: { value: boolean };
    /* While set, the machine does not answer a mark until it resolves. */
    holdMark: { gate: Promise<void> | null };
}

/* What editors on one file share: the machine's runs and the group an answer in one reaches the others through. */
interface Shared {
    daemon: { runs: ProvenanceRun[] };
    group: ReviewGroup;
    holdMark: Setup['holdMark'];
    marked: Setup['marked'];
}

function setup(
    runs: ProvenanceRun[],
    mode: 'review' | 'gutter' | 'off' = 'review',
    chats: readonly string[] = ['chat-a'],
    shared?: Shared,
    disk = DISK
): Setup {
    const editor = new FakeEditorEngine().mount({} as HTMLElement, { text: disk, theme: 'light' });
    const timers = new ManualTimers();
    const daemon = shared?.daemon ?? { runs };
    const holdMark = shared?.holdMark ?? { gate: null };
    const marked: Setup['marked'] = shared?.marked ?? [];
    const offered: Setup['offered'] = [];
    const focused: string[] = [];
    const failMark = { value: false };
    const changes = new AgentChanges(
        editor,
        {
            read: async (): Promise<ProvenanceReadResult> => ({ mtime: 10, lines: disk.trimEnd().split('\n').length, runs: daemon.runs }),
            disk: () => ({ text: disk, mtime: 10 }),
            nameOf: () => 'Claude Code'
        },
        timers
    );
    const review = new AgentReview(
        editor,
        changes,
        {
            mark: async (ids, state) => {
                await holdMark.gate;
                if (failMark.value) {
                    throw new Error('refused');
                }
                marked.push({ ids, state });
                // The machine takes the state; its runs come back without them.
                daemon.runs = daemon.runs.map((candidate) => (ids.includes(candidate.id) ? { ...candidate, review: state } : candidate));
            },
            offer: (chatId, text) => offered.push({ chatId, text }),
            focusChat: (chatId) => focused.push(chatId),
            chatExists: (chatId) => chats.includes(chatId),
            label: () => 'src/score.ts',
            language: () => 'typescript'
        },
        shared?.group
    );
    changes.configure({ mode, attribution: true });
    return { editor, changes, review, timers, marked, offered, focused, daemon, failMark, holdMark };
}

function rowIds(editor: FakeEditor): string[] {
    return (editor.widgetsByOwner.get('review') ?? []).map((row) => row.id);
}

function actionLines(editor: FakeEditor): Array<[string, number]> {
    return (editor.lineActionsByOwner.get('review') ?? []).map((action) => [action.id, action.line]);
}

describe('the rows of a review', () => {
    test('a settled turn gets a row per run, with its lines tinted as added', async () => {
        const { editor } = setup([run('r1', 2, 3), run('r2', 6, 6)]);
        await flush();
        expect(rowIds(editor)).toEqual(['r1', 'r2']);
        expect((editor.widgetsByOwner.get('review') ?? []).map((row) => [row.line, row.placement])).toEqual([
            [1, 'above'],
            [5, 'above']
        ]);
        expect(editor.lineHighlights.map((highlight) => [highlight.startLine, highlight.endLine, highlight.sign])).toEqual([
            [2, 3, '+'],
            [6, 6, '+']
        ]);
    });

    test('a turn that still writes has none until it is done', async () => {
        const { editor, changes } = setup([run('r1', 2, 3)]);
        changes.changed({ projectId: 'p1', path: '/work/score.ts', chatId: 'chat-a', turnId: 'turn-1', live: true });
        await flush();
        expect(rowIds(editor)).toEqual([]);

        changes.changed({ projectId: 'p1', path: '/work/score.ts', chatId: 'chat-a', turnId: 'turn-1', live: false });
        await flush();
        expect(rowIds(editor)).toEqual(['r1']);
    });

    test('gutter mode draws the bars and no rows', async () => {
        const gutter = setup([run('r1', 2, 3)], 'gutter');
        await flush();
        expect(rowIds(gutter.editor)).toEqual([]);
        expect(gutter.editor.attributionMarks).toHaveLength(1);
        expect(gutter.review.store.getState().items).toEqual([]);
    });

    test('a run already kept has no row and keeps its bar', async () => {
        const { editor } = setup([run('r1', 2, 3, { review: 'kept' })]);
        await flush();
        expect(rowIds(editor)).toEqual([]);
        expect(editor.attributionMarks).toHaveLength(1);
    });

    test('lines removed with nothing added stand in front of the line behind them', async () => {
        const { editor, review } = setup([run('r1', 4, 3, { before: ['gone one', 'gone two'] })]);
        await flush();
        expect((editor.widgetsByOwner.get('review') ?? []).map((row) => [row.id, row.line, row.placement])).toEqual([['r1', 3, 'above']]);
        // Its buttons stand in that row, and after no line.
        expect(actionLines(editor)).toEqual([]);
        expect(editor.lineHighlights).toEqual([]);
        expect(review.store.getState().items[0]).toMatchObject({ undoable: true, startLine: 4 });
    });
});

describe('where the buttons stand', () => {
    test('the buttons of a run stand after its first added line, and its removed lines get a row of their own above it', async () => {
        const { editor } = setup([run('r1', 2, 3), run('r2', 6, 6, { before: undefined })]);
        await flush();
        expect(actionLines(editor)).toEqual([
            ['r1', 1],
            ['r2', 5]
        ]);
        // A run that replaced nothing the machine kept has no lines to show, so no row.
        expect(rowIds(editor)).toEqual(['r1']);
    });

    test('the removed lines carry the words the added lines replaced', async () => {
        const { review } = setup([run('r1', 2, 2, { before: ['two old'] })]);
        await flush();
        expect(review.store.getState().items[0]!.replaced).toEqual([[[4, 7]]]);
    });
});

describe('Keep', () => {
    test('marks the run kept, takes its row and buttons away and leaves the bar', async () => {
        const { editor, review, marked } = setup([run('r1', 2, 3), run('r2', 6, 6)]);
        await flush();
        review.keep('r1');
        expect(rowIds(editor)).toEqual(['r2']);
        expect(actionLines(editor)).toEqual([['r2', 5]]);
        await flush();
        expect(marked).toEqual([{ ids: ['r1'], state: 'kept' }]);
        expect(rowIds(editor)).toEqual(['r2']);
        expect(editor.attributionMarks).toHaveLength(2);
        expect(editor.getText()).toBe(DISK);
    });

    test('a refusal of the machine brings the row back', async () => {
        const { editor, review, failMark } = setup([run('r1', 2, 3)]);
        await flush();
        failMark.value = true;
        review.keep('r1');
        await flush();
        expect(rowIds(editor)).toEqual(['r1']);
    });

    test('Keep all marks every run at once', async () => {
        const { editor, review, marked } = setup([run('r1', 2, 3), run('r2', 6, 6)]);
        await flush();
        review.keepAll();
        await flush();
        expect(marked).toEqual([{ ids: ['r1', 'r2'], state: 'kept' }]);
        expect(rowIds(editor)).toEqual([]);
    });
});

describe('Undo', () => {
    test('puts the lines the run replaced back as one edit, marks it undone and tells the chat in its draft', async () => {
        const { editor, review, marked, offered, focused } = setup([run('r1', 2, 3, { before: ['was two'] })]);
        await flush();
        const sources: string[] = [];
        editor.onTextChange((change) => sources.push(change.source));

        review.undo('r1');
        await flush();

        expect(editor.getText()).toBe(DISK.replace('two\nthree', 'was two'));
        expect(sources).toEqual(['command']);
        expect(marked).toEqual([{ ids: ['r1'], state: 'undone' }]);
        expect(offered).toEqual([{ chatId: 'chat-a', text: 'I reverted your change in src/score.ts:2-3.\n\n' }]);
        expect(focused).toEqual([]);
    });

    test('puts back lines the agent removed', async () => {
        const { editor, review } = setup([run('r1', 4, 3, { before: ['gone one', 'gone two'] })]);
        await flush();
        review.undo('r1');
        await flush();
        expect(editor.getText()).toBe(DISK.replace('four', 'gone one\ngone two\nfour'));
    });

    test('a run without the lines it replaced offers Comment only', async () => {
        const { editor, review, offered, marked } = setup([run('r1', 2, 3, { before: undefined })]);
        await flush();
        expect(review.store.getState().items[0]!.undoable).toBe(false);
        review.undo('r1');
        await flush();
        expect(editor.getText()).toBe(DISK);
        expect(marked).toEqual([]);
        expect(offered).toEqual([]);
    });

    test('a run an edit cut through cannot be put back', async () => {
        const { editor, review, timers } = setup([run('r1', 2, 5)]);
        await flush();
        editor.type(DISK.replace('three\n', 'three\nTYPED\n'));
        timers.advance(200);
        expect(review.store.getState().items[0]).toMatchObject({ undoable: false, run: { id: 'r1' } });
    });

    test('right after typing, puts the lines back where the text has them now', async () => {
        const { editor, review, offered } = setup([run('r1', 3, 4, { before: ['was three'] }), run('r2', 7, 6, { before: ['gone'] })]);
        await flush();
        editor.type(`top\n${DISK}`);
        review.undoAll();
        await flush();
        expect(editor.getText()).toBe('top\none\ntwo\nwas three\nfive\nsix\ngone\nseven\neight\n');
        expect(offered[0]?.text).toContain('src/score.ts:4-5');
    });

    test('leaves a change alone that was typed in since it was drawn', async () => {
        const { editor, review, marked } = setup([run('r1', 2, 3)]);
        await flush();
        const typed = DISK.replace('three', 'three!');
        editor.type(typed);
        review.undo('r1');
        await flush();
        expect(editor.getText()).toBe(typed);
        expect(marked).toEqual([]);
    });

    test('a chat that is gone gets no line', async () => {
        const { review, offered, marked } = setup([run('r1', 2, 3)], 'review', []);
        await flush();
        review.undo('r1');
        await flush();
        expect(marked).toHaveLength(1);
        expect(offered).toEqual([]);
    });

    test('Undo all puts back every run that can be, in one edit, and says so once per chat', async () => {
        const { editor, review, marked, offered } = setup(
            [
                run('r1', 2, 3, { before: ['was two'] }),
                run('r2', 4, 4, { before: ['was four'] }),
                run('r3', 7, 7, { before: undefined }),
                run('r4', 6, 6, { before: ['was six'], chatId: 'chat-b' })
            ],
            'review',
            ['chat-a', 'chat-b']
        );
        await flush();
        const sources: string[] = [];
        editor.onTextChange((change) => sources.push(change.source));

        review.undoAll();
        await flush();

        expect(editor.getText()).toBe('one\nwas two\nwas four\nfive\nwas six\nseven\neight\n');
        expect(sources).toEqual(['command']);
        expect(marked).toEqual([{ ids: ['r1', 'r2', 'r4'], state: 'undone' }]);
        expect(offered).toEqual([
            { chatId: 'chat-a', text: 'I reverted your changes in src/score.ts:2-3, src/score.ts:4.\n\n' },
            { chatId: 'chat-b', text: 'I reverted your change in src/score.ts:6.\n\n' }
        ]);
        expect(revertNote(['a.ts:1'])).toBe('I reverted your change in a.ts:1.');
    });
});

describe('Comment', () => {
    test('goes to the chat draft with the file, the lines and the code, and brings the chat into view', async () => {
        const { review, offered, focused } = setup([run('r1', 2, 3)]);
        await flush();
        review.openComment('r1');
        review.setComment('  use a smaller number ');
        review.submitComment();

        expect(offered).toEqual([{ chatId: 'chat-a', text: 'src/score.ts:2-3\n```typescript\ntwo\nthree\n```\nuse a smaller number\n\n' }]);
        expect(focused).toEqual(['chat-a']);
        expect(review.store.getState().commenting).toBeNull();
    });

    test('the card is a row of its own under the last line of the change, and gone with the comment', async () => {
        const { editor, review } = setup([run('r1', 2, 3)]);
        await flush();
        review.openComment('r1');
        expect((editor.widgetsByOwner.get('review') ?? []).map((row) => [row.id, row.line, row.placement])).toEqual([
            ['r1', 1, 'above'],
            [commentRowId('r1'), 2, 'below']
        ]);
        review.closeComment();
        expect(rowIds(editor)).toEqual(['r1']);
    });

    test('an empty comment goes nowhere', async () => {
        const { review, offered } = setup([run('r1', 2, 3)]);
        await flush();
        review.openComment('r1');
        review.submitComment();
        expect(offered).toEqual([]);
        expect(review.store.getState().commenting).not.toBeNull();
    });
});

describe('stepping through the changes', () => {
    test('goes to the next change after the caret and wraps, and back to the one before it', async () => {
        const { editor, review } = setup([run('r1', 2, 3), run('r2', 6, 6)]);
        await flush();
        review.step(1);
        expect(editor.revealedLine).toBe(2);
        editor.setCaret({ line: 1, character: 0 });
        review.step(1);
        expect(editor.revealedLine).toBe(6);
        editor.setCaret({ line: 5, character: 0 });
        review.step(1);
        expect(editor.revealedLine).toBe(2);
        // Revealing a line puts the caret there, which the fake leaves to the test.
        editor.setCaret({ line: 1, character: 0 });
        review.step(-1);
        expect(editor.revealedLine).toBe(6);
        expect(review.store.getState().current).toBe(1);
    });

    test('visits both changes that start on one line', async () => {
        const { editor, review } = setup([run('r1', 2, 2), run('r2', 5, 4), run('r3', 5, 5), run('r4', 7, 7)]);
        await flush();
        const visited: Array<number | null> = [];
        for (let i = 0; i < 5; i++) {
            review.step(1);
            editor.setCaret({ line: editor.revealedLine! - 1, character: 0 });
            visited.push(review.store.getState().current);
        }
        expect(visited).toEqual([0, 1, 2, 3, 0]);
    });

    test('wraps from a removal at the end of a file that has no last newline', async () => {
        const { editor, review } = setup([run('r1', 2, 2), run('r2', 9, 8)], 'review', ['chat-a'], undefined, DISK.trimEnd());
        await flush();
        expect(review.store.getState().items).toHaveLength(2);
        editor.setCaret({ line: 4, character: 0 });
        review.step(1);
        expect(review.store.getState().current).toBe(1);
        editor.setCaret({ line: 7, character: 0 });
        review.step(1);
        expect(review.store.getState().current).toBe(0);
    });

    test('the editor knows its review for the commands', async () => {
        const { editor, review } = setup([]);
        expect(agentReviewOf(editor)).toBe(review);
        review.dispose();
        expect(agentReviewOf(editor)).toBeNull();
    });
});

describe('two editors on one file', () => {
    function pair(runs: ProvenanceRun[]): { first: Setup; second: Setup; shared: Shared } {
        const shared: Shared = { daemon: { runs }, group: new ReviewGroup(), holdMark: { gate: null }, marked: [] };
        return { first: setup(runs, 'review', ['chat-a'], shared), second: setup(runs, 'review', ['chat-a'], shared), shared };
    }

    test('Keep in one takes the row out of the other at once, before the machine has answered', async () => {
        const { first, second, shared } = pair([run('r1', 2, 3), run('r2', 6, 6)]);
        await flush();
        let answer: () => void = () => undefined;
        shared.holdMark.gate = new Promise<void>((resolve) => (answer = resolve));

        first.review.keep('r1');
        expect(rowIds(first.editor)).toEqual(['r2']);
        expect(rowIds(second.editor)).toEqual(['r2']);
        expect(actionLines(second.editor)).toEqual([['r2', 5]]);
        expect(shared.marked).toEqual([]);

        answer();
        await flush();
        expect(shared.marked).toEqual([{ ids: ['r1'], state: 'kept' }]);
        expect(second.review.store.getState().items.map((item) => item.run.id)).toEqual(['r2']);
    });

    test('Undo in one puts the lines back there and takes the change out of the other', async () => {
        const { first, second, shared } = pair([run('r1', 2, 3, { before: ['was two'] })]);
        await flush();
        first.review.undo('r1');
        await flush();
        expect(first.editor.getText()).toBe(DISK.replace('two\nthree', 'was two'));
        expect(second.review.store.getState().items).toEqual([]);
        expect(shared.marked).toEqual([{ ids: ['r1'], state: 'undone' }]);
    });

    test('a refusal brings the row back in both', async () => {
        const { first, second } = pair([run('r1', 2, 3)]);
        await flush();
        first.failMark.value = true;
        first.review.keep('r1');
        await flush();
        expect(rowIds(first.editor)).toEqual(['r1']);
        expect(rowIds(second.editor)).toEqual(['r1']);
    });

    test('an editor that is gone no longer hears the others', async () => {
        const { first, second, shared } = pair([run('r1', 2, 3), run('r2', 6, 6)]);
        await flush();
        expect(rowIds(first.editor)).toEqual(['r1', 'r2']);
        expect(rowIds(second.editor)).toEqual(['r1', 'r2']);
        expect(actionLines(second.editor)).toEqual([
            ['r1', 1],
            ['r2', 5]
        ]);

        let answer: () => void = () => undefined;
        shared.holdMark.gate = new Promise<void>((resolve) => (answer = resolve));
        second.review.dispose();
        second.changes.dispose();
        try {
            expect(rowIds(second.editor)).toEqual([]);
            expect(actionLines(second.editor)).toEqual([]);
            first.review.keep('r1');
            expect(rowIds(first.editor)).toEqual(['r2']);
            expect(actionLines(first.editor)).toEqual([['r2', 5]]);
            expect(shared.marked).toEqual([]);
            expect(rowIds(second.editor)).toEqual([]);
            expect(actionLines(second.editor)).toEqual([]);
        } finally {
            answer();
            await flush();
            first.review.dispose();
            first.changes.dispose();
        }
        expect(shared.marked).toEqual([{ ids: ['r1'], state: 'kept' }]);
        expect(rowIds(second.editor)).toEqual([]);
        expect(actionLines(second.editor)).toEqual([]);
    });
});

describe('hiding the lines no change is near', () => {
    const LONG = Array.from({ length: 40 }, (_, index) => `line ${index + 1}`).join('\n') + '\n';
    const AFTER_REVIEW = { collapsed: [{ startLine: 0, endLine: 14 }], custom: [{ startLine: 2, endLine: 4 }] };

    afterEach(() => {
        useReviewFocus.setState({ onlyChanges: false });
    });

    test('folds everything but the changes and three lines around them while it is on, and puts back the folds from before when it goes off', async () => {
        const { editor, review, changes } = setup([run('r1', 18, 19)], 'review', ['chat-a'], undefined, LONG);
        editor.setFolds(AFTER_REVIEW);
        await flush();
        expect(editor.getFolds()).toEqual(AFTER_REVIEW);

        useReviewFocus.getState().setOnlyChanges(true);
        expect(editor.getFolds().custom).toEqual([
            { startLine: 0, endLine: 13 },
            { startLine: 21, endLine: 40 }
        ]);

        useReviewFocus.getState().setOnlyChanges(false);
        expect(editor.getFolds()).toEqual(AFTER_REVIEW);
        review.dispose();
        changes.dispose();
    });

    test('hides them as soon as the changes are drawn when the choice was made before, and shows every line again when the last change is answered', async () => {
        useReviewFocus.getState().setOnlyChanges(true);
        const { editor, review, changes } = setup([run('r1', 18, 19)], 'review', ['chat-a'], undefined, LONG);
        await flush();
        expect(editor.getFolds().custom).toHaveLength(2);

        review.keep('r1');
        await flush();
        expect(editor.getFolds().custom).toEqual([]);
        review.dispose();
        changes.dispose();
    });

    test('leaves the folds of a person alone while the choice is off, and gives them back when the review goes', async () => {
        const { editor, review, changes } = setup([run('r1', 18, 19)], 'review', ['chat-a'], undefined, LONG);
        editor.setFolds(AFTER_REVIEW);
        await flush();
        expect(editor.getFolds()).toEqual(AFTER_REVIEW);

        useReviewFocus.getState().setOnlyChanges(true);
        review.dispose();
        expect(editor.getFolds()).toEqual(AFTER_REVIEW);
        changes.dispose();
    });
});
