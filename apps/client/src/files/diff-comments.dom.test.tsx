import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { EMPTY_DRAFT, readDraft, writeDraft } from '@adecore/agents-react/chat';
import { useChats } from '@adecore/agents-react/state';
import type { Worktree } from '@ruimte/contracts';
import { act } from 'react';
import { useChatChooser } from '@/chat-offer/chat-chooser';
import { useEndpoints } from '@/state/endpoints';
import { useFiles, type FileTabView } from '@/state/files';
import { useGit } from '@/state/git';
import { endpointKey } from '@/state/keys';
import { useSettings } from '@/state/settings';
import { useTasks } from '@/state/tasks';
import { agentChatDialog } from '@/surface/agent-chat-dialog';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, mount, pressKey, until, type Mounted } from '../../testing/dom';
import { buttonWithText, menuItem, typeInto } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { taskOf } from '../../testing/task';
import { useDiffReviews } from './diff-comments';

const CWD = '/work/atlas';
const TREE = '/trees/cart';
const COMMIT = 'c'.repeat(40);
const FILE_DIFF: FileTabView = { kind: 'diff', cwd: CWD, scope: 'worktree', staged: false };
const CANVAS = {
    kind: 'canvas',
    id: 'canvas',
    name: 'Canvas',
    nodes: [
        { id: 'writer', kind: 'chat', title: 'Writer', x: 0, y: 0, w: 400, h: 400, cwd: TREE },
        { id: 'other', kind: 'chat', title: 'Other', x: 500, y: 0, w: 400, h: 400 }
    ],
    edges: [],
    texts: [],
    groups: []
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function patchOf(path: string, from = 1, added: readonly string[] = ['fresh']): string {
    const insert = added.map((line) => `+${line}\n`).join('');

    return `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -${from},4 +${from},${3 + added.length} @@\n head\n keep\n-old\n${insert} tail\n`;
}

function change(path: string, diff = patchOf(path)) {
    return { path, diff, added: 1, deleted: 1, binary: false, kind: 'update' as const };
}

function panes(): HTMLTextAreaElement[] {
    return [...document.querySelectorAll<HTMLTextAreaElement>('.file-diff .adecore-editor-diff textarea.se-input')];
}

function card(label: string): HTMLTextAreaElement | null {
    return document.querySelector<HTMLTextAreaElement>(`textarea[aria-label="Comment on ${label}"]`);
}

async function open(path: string, view: FileTabView): Promise<void> {
    await act(async () => useFiles.getState().open(path, 8, view));
    await until(() => panes().length > 0);
}

/* The diff of one file and the diff of its whole worktree, both drawn, with the last one in front. */
async function openBoth(): Promise<void> {
    await act(async () => useGit.getState().setCommitFile(`checkout:${TREE}`, 'src/cart.ts'));
    await open(`${TREE}/src/cart.ts`, { ...FILE_DIFF, cwd: TREE });
    await act(async () => useFiles.setState((state) => ({ tabs: state.tabs.map((tab) => ({ ...tab, pinned: true })) })));
    await act(async () => useFiles.getState().open(TREE, 8, { kind: 'diff', cwd: TREE, scope: 'base', staged: false, base: 'main' }));
    await until(() => panes().length === 2);
}

/* Puts the caret `down` lines under the first one of a pane and comments there. */
async function comment(down: number, label: string, text: string, pane = 0): Promise<void> {
    const input = panes()[pane]!;
    await act(async () => input.focus());

    for (let step = 0; step < 20; step++) {
        await pressKey(input, 'ArrowUp');
    }

    for (let step = 0; step < down; step++) {
        await pressKey(input, 'ArrowDown');
    }

    await until(() => buttonWithText('Comment') !== null);
    await clickOn(buttonWithText('Comment'));
    await until(() => card(label) !== null);
    await typeInto(card(label)!, text);
    await clickOn(buttonWithText('Add comment'));
    await until(() => card(label) === null);
}

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('git.diff', ({ path, commit }) =>
        path === undefined
            ? {
                  path: '',
                  diff: '',
                  added: 2,
                  deleted: 2,
                  binary: false,
                  files: [change('src/cart.ts'), change('src/total.ts')],
                  ...(commit === undefined ? {} : { commit: { hash: commit, shortHash: 'ccccccc', subject: 'Count again', author: 'Bas', at: 0, refs: [] } })
              }
            : change(path)
    );
    machine.answer('git.worktree-list', () => ({ worktrees: [{ path: TREE, branch: 'cart', nodeId: 'writer' } as Worktree] }) as never);
    workspace = await openFakeWorkspace(machine, { views: [CANVAS] } as never, { activeViewId: CANVAS.id, views: {} });
    page = mount();
    await page.renderApp();
});

afterEach(async () => {
    await act(async () => {
        useSettings.getState().update({ diffLayout: 'stacked' });
        useDiffReviews.setState({ reviews: {} });
        useFiles.setState({ tabs: [] });
        writeDraft('writer', EMPTY_DRAFT);
        writeDraft('other', EMPTY_DRAFT);
        writeDraft('importer', EMPTY_DRAFT);
        useTasks.setState({ byEndpoint: {} });
        agentChatDialog.set(null);
    });
    await page.unmount();
    workspace.close();
});

describe('commenting on a diff', () => {
    test('comments on several files of a worktree go to its chat as one message that nobody sent', async () => {
        await open(TREE, { kind: 'diff', cwd: TREE, scope: 'base', staged: false, base: 'main' });
        await comment(3, 'cart.ts:3', 'Rename this.');
        await act(async () => useGit.getState().setCommitFile(`checkout:${TREE}`, 'src/total.ts'));
        await until(() => panes().length > 0 && document.body.textContent?.includes('Rename this.') === false);
        await comment(2, 'total.ts:3 before the change', 'Why did this go?');
        await until(() => document.body.textContent?.includes('2 unsent comments in 2 files') === true);
        await until(() => document.body.textContent?.includes('Goes to the draft in Writer') === true);
        await clickOn(buttonWithText('Add to draft'));

        expect(readDraft('writer').text).toBe(
            [
                `Comments on the changes in ${TREE}. The line numbers are from when each comment was written, so go by the quoted code:`,
                'src/cart.ts:3\n```\nfresh\n```\nRename this.',
                'src/total.ts:3 (before the change)\n```\nold\n```\nWhy did this go?\n\n'
            ].join('\n\n')
        );
        expect(machine.requests('chat.send')).toEqual([]);
        expect(useDiffReviews.getState().reviews).toEqual({});
    });

    test('a worktree a person made names no chat, so the only chat that works in it gets the comments', async () => {
        await act(async () => useGit.getState().setCommitFile(`checkout:${TREE}`, 'src/cart.ts'));
        await open(TREE, { kind: 'diff', cwd: TREE, scope: 'base', staged: false, base: 'main' });
        await comment(3, 'cart.ts:3', 'Rename this.');
        machine.answer('git.worktree-list', () => ({ worktrees: [{ path: TREE, branch: 'cart' } as Worktree] }) as never);
        await act(async () => machine.emit('git.worktrees', { repo: CWD } as never));
        await until(() => document.body.textContent?.includes('Goes to the draft in Writer') === true);
        await clickOn(buttonWithText('Add to draft'));

        expect(readDraft('writer').text).toContain('src/cart.ts:3');
    });

    for (const [status, line] of [
        ['done', 'Goes to the draft in Import customers'],
        ['cancelled', 'Goes to the draft in Other, which opened Import customers']
    ] as const) {
        test(`comments on the worktree of an agent in no view name it once its task is ${status}`, async () => {
            machine.answer('git.worktree-list', () => ({ worktrees: [{ path: TREE, branch: 'cart', nodeId: 'importer' } as Worktree] }) as never);
            await act(async () => {
                const endpointId = useEndpoints.getState().activeId;
                const task = taskOf('task-1', { projectId: 'project-atlas', parentId: 'other', childId: 'importer', title: 'Import customers', status });
                useTasks.getState().putTask(endpointId, task);
                useChats.getState().status(endpointKey(endpointId, 'importer'), chatInfoOf('importer', { cwd: TREE }));
                machine.emit('git.worktrees', { repo: CWD } as never);
            });
            await open(TREE, { kind: 'diff', cwd: TREE, scope: 'base', staged: false, base: 'main' });
            await comment(3, 'cart.ts:3', 'Rename this.');
            await until(() => document.body.textContent?.includes(line) === true);
            await clickOn(buttonWithText('Add to draft'));

            expect(readDraft(status === 'done' ? 'importer' : 'other').text).toContain('src/cart.ts:3');
            expect(machine.requests('chat.send')).toEqual([]);
        });
    }

    test('a comment waits while its diff is closed, and Remove takes it away', async () => {
        await open(`${CWD}/src/cart.ts`, FILE_DIFF);
        await comment(3, 'cart.ts:3', 'Rename this.');
        await act(async () => useFiles.getState().close(`diff:${CWD}/src/cart.ts`));
        await until(() => panes().length === 0);
        await open(`${CWD}/src/cart.ts`, FILE_DIFF);
        await until(() => document.body.textContent?.includes('Rename this.') === true);
        await clickOn(buttonWithText('Remove'));

        expect(document.body.textContent).not.toContain('Rename this.');
        expect(document.body.textContent).not.toContain('not sent yet');
    });

    test('a person picks the chat for a checkout no chat owns', async () => {
        await open(`${CWD}/src/cart.ts`, FILE_DIFF);
        await comment(3, 'cart.ts:3', 'Rename this.');
        await clickOn(buttonWithText('Choose a chat'));
        await until(() => menuItem('Other') !== null);

        // Closing the menu sends nothing, so the comment is still there for a next try.
        expect(document.body.textContent).toContain('1 comment not sent yet');

        await clickOn(menuItem('Other'));

        expect(readDraft('other').text).toBe(
            'Comments on the changes. The line numbers are from when each comment was written, so go by the quoted code:\n\nsrc/cart.ts:3\n```\nfresh\n```\nRename this.\n\n'
        );
        await until(() => document.body.textContent?.includes('not sent yet') === false);
    });

    test.each([
        ['a repository outside the project', '/work/shared', CWD],
        ['a repository in the project folder', `${CWD}/packages/api`, `${CWD}/packages/api`],
        ['a worktree', TREE, TREE],
        ['a repository of a worktree set', '/sets/cart/api', '/sets/cart']
    ])('a new chat for %s works in a folder of the project', async (_what, cwd, folder) => {
        const set = { path: '/sets/cart', branch: 'cart', members: [{ label: 'api', main: `${CWD}/api`, path: '/sets/cart/api' }], skipped: [] };
        machine.answer('git.worktreeSets', () => ({ sets: [set] }));
        await open(`${cwd}/src/cart.ts`, { ...FILE_DIFF, cwd });
        await comment(3, 'cart.ts:3', 'Rename this.');
        const choose = buttonWithText('Choose a chat') ?? buttonWithText('Another chat');
        await clickOn(choose);
        await until(() => useChatChooser.getState().request !== null);

        expect(useChatChooser.getState().request!.offer.source).toEqual({ folder });
        await act(async () => useChatChooser.getState().close());
    });

    test('the comments of a commit are apart from those of the checkout and name the commit', async () => {
        await open(CWD, { kind: 'diff', cwd: CWD, scope: 'commit', staged: false, commit: COMMIT });
        await comment(3, 'cart.ts:3', 'Rename this.');
        await clickOn(buttonWithText('Choose a chat'));
        await until(() => menuItem('Other') !== null);
        await clickOn(menuItem('Other'));

        expect(readDraft('other').text).toStartWith('Comments on commit cccccccccccc:\n\nsrc/cart.ts:3\n');
    });

    test('a comment being typed keeps its text and the keyboard while the file changes under it', async () => {
        await open(`${CWD}/src/cart.ts`, FILE_DIFF);
        const input = panes()[0]!;
        await act(async () => input.focus());

        for (let step = 0; step < 3; step++) {
            await pressKey(input, 'ArrowDown');
        }

        await clickOn(buttonWithText('Comment'));
        await until(() => card('cart.ts:3') !== null);
        const typing = card('cart.ts:3')!;
        await act(async () => typing.focus());
        await typeInto(typing, 'Rename');
        machine.answer('git.diff', () => change('src/cart.ts', patchOf('src/cart.ts', 1, ['above', 'fresh'])));
        await act(async () => machine.emit('git.changed', { cwd: CWD } as never));
        await until(() => card('cart.ts:4') !== null);

        expect(card('cart.ts:4')).toBe(typing);
        expect(typing.value).toBe('Rename');
        expect(document.activeElement).toBe(typing);
    });

    test('two diffs of a file that number its lines differently each show a comment at their own line', async () => {
        machine.answer('git.diff', ({ path }) =>
            path === undefined
                ? { path: '', diff: '', added: 1, deleted: 1, binary: false, files: [change('src/cart.ts', patchOf('src/cart.ts', 1))] }
                : change(path, patchOf(path, 6))
        );
        await openBoth();
        await comment(2, 'cart.ts:3 before the change', 'Keep this.');

        expect(document.body.textContent).toContain('Keep this.');
        expect(document.body.textContent).not.toContain('could not be shown');
    });

    test('a comment holds still in one diff while another one already has the edit above it', async () => {
        await openBoth();
        await comment(3, 'cart.ts:3', 'Rename this.');
        const written = Object.values(useDiffReviews.getState().reviews);
        machine.answer('git.diff', ({ path }) =>
            path === undefined ? new Promise<never>(() => undefined) : change(path, patchOf(path, 1, ['above', 'fresh']))
        );
        await act(async () => machine.emit('git.changed', { cwd: TREE } as never));
        await until(() => document.body.textContent?.includes('cart.ts:4') === true);

        expect(document.body.textContent).toContain('cart.ts:3');
        expect(document.body.textContent).not.toContain('could not be shown');
        expect(Object.values(useDiffReviews.getState().reviews)).toEqual(written);
    });

    test('in a split diff the comment stands under its own side and the other side leaves room', async () => {
        await act(async () => useSettings.getState().update({ diffLayout: 'split' }));
        await open(`${CWD}/src/cart.ts`, FILE_DIFF);
        await until(() => panes().length === 2);
        await comment(2, 'cart.ts:3 before the change', 'Keep this.');
        const [old, fresh] = [...document.querySelectorAll('.adecore-editor-diff-side')];

        await until(() => old!.textContent?.includes('Keep this.') === true);
        expect(fresh!.textContent).not.toContain('Keep this.');

        const heights = [old, fresh].map((side) => side!.querySelector<HTMLElement>('[data-widget-id^="widget:diff-comments:"]')?.style.height);
        expect(heights).toEqual(['112px', '112px']);
    });

    test('a line a person unfolded takes a comment, and the cards stay on their lines', async () => {
        const before = Array.from({ length: 20 }, (_, i) => `row ${i + 1}\n`);
        const after = before.map((line, i) => (i === 14 ? 'changed\n' : line));
        const diff = '--- a/src/cart.ts\n+++ b/src/cart.ts\n@@ -14,3 +14,3 @@\n row 14\n-row 15\n+changed\n row 16\n';
        machine.answer('git.diff', () => ({ ...change('src/cart.ts', diff), oldText: before.join(''), newText: after.join('') }));
        await open(`${CWD}/src/cart.ts`, FILE_DIFF);
        await comment(2, 'cart.ts:15', 'Below.');
        await clickOn(document.querySelector('.adecore-editor-diff-gap button'));
        await until(() => panes()[0]!.value.startsWith('row 1\n'));
        await comment(3, 'cart.ts:4', 'Above.');

        const reviews = Object.values(useDiffReviews.getState().reviews).flat();

        expect(reviews.map(({ startLine, lines, text }) => ({ startLine, lines, text }))).toEqual([
            { startLine: 15, lines: ['changed'], text: 'Below.' },
            { startLine: 4, lines: ['row 4'], text: 'Above.' }
        ]);
        const top = (text: string): number =>
            Number.parseInt([...document.querySelectorAll<HTMLElement>('.se-block')].find((row) => row.textContent?.includes(text))!.style.top, 10);
        expect(top('Above.')).toBeLessThan(top('Below.'));
    });

    test('the menu of the diff comments on the line of the caret', async () => {
        await open(`${CWD}/src/cart.ts`, FILE_DIFF);
        await act(async () => panes()[0]!.focus());
        await pressKey(panes()[0]!, 'ArrowDown');
        await clickOn(document.querySelector('button[aria-label="More"]'));
        await until(() => menuItem('Comment on line 2') !== null);
        await clickOn(menuItem('Comment on line 2'));
        await until(() => card('cart.ts:2') !== null);
    });

    test('Remove all can be taken back', async () => {
        await open(`${CWD}/src/cart.ts`, FILE_DIFF);
        await comment(3, 'cart.ts:3', 'Rename this.');
        await clickOn(buttonWithText('Remove all'));

        expect(document.body.textContent).not.toContain('not sent yet');

        await until(() => buttonWithText('Undo') !== null);
        await clickOn(buttonWithText('Undo'));
        await until(() => document.body.textContent?.includes('Rename this.') === true);
    });
});
