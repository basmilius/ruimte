import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { Worktree, WorktreeTests } from '@ruimte/contracts';
import { act } from 'react';
import { useFiles } from '@/state/files';
import { TransportError } from '@/transport-api/transport';
import { worktreeMergeDialog, worktreeSetMergeDialog } from '@/worktrees/dialogs';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const GONE: Worktree = { path: '/worktrees/lexer', branch: 'lexer', missing: true, work: { changed: 0, untracked: 0, ahead: 1 } };
const PARSER: Worktree = { path: '/worktrees/parser', branch: 'parser', work: { changed: 0, untracked: 0, ahead: 2 } };

const RUN = { launchId: 'tests', name: 'Unit tests', endedAt: 0, commit: 'b81d03e0000', changed: false };
const TESTED: Worktree = {
    ...PARSER,
    from: { branch: 'main', commit: 'abc' },
    work: { changed: 1, untracked: 1, ahead: 5 },
    size: { files: 12, added: 634, deleted: 91 }
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

/* The one in the footer: the strategies above it have a "Merge" too. */
function mergeButton(): HTMLButtonElement | undefined {
    return [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].findLast((button) => button.textContent?.trim() === 'Merge');
}

beforeEach(async () => {
    localStorage.clear();
    machine = new FakeMachine();
    machine.answer('git.worktree-list', () => ({ worktrees: [GONE, PARSER] }));
    machine.answer('git.worktree-merge', ({ actionId }) => ({ actionId, summary: 'Merged parser.', output: '' }));
    workspace = await openFakeWorkspace(machine, { views: [] }, { activeViewId: null, views: {} });
    page = mount();
    await page.renderApp();
});

afterEach(async () => {
    await act(async () => {
        worktreeMergeDialog.set(null);
        worktreeSetMergeDialog.set(null);
    });
    await page.unmount();
    workspace.close();
});

test('merges the worktrees asked about, without one that is gone from disk', async () => {
    await act(async () => worktreeMergeDialog.set({ folder: '/work/atlas', paths: [GONE.path, PARSER.path] }));
    await until(() => mergeButton()?.disabled === false);
    await clickOn(mergeButton() ?? null);

    await until(() => document.body.textContent?.includes('Merged parser.') === true);
    expect(machine.requests('git.worktree-merge').map((request) => request.path)).toEqual([PARSER.path]);
});

function dialog(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[role="dialog"]');
}

/* The dialog over one worktree whose tests stand like this. */
async function ask(tests: WorktreeTests): Promise<void> {
    machine.answer('git.worktree-list', () => ({ worktrees: [{ ...TESTED, tests }] }));
    await act(async () => worktreeMergeDialog.set({ folder: '/work/atlas', paths: [TESTED.path] }));
    await until(() => dialog()?.textContent?.includes('12 files') === true);
}

test('says how much the worktree changed and that its tests passed, and opens the changes', async () => {
    await ask({ result: { ...RUN, exitCode: 0 } });

    expect(dialog()!.textContent).toContain('12 files in 5 commits, 2 not committed');
    expect(dialog()!.textContent).toContain('+634');
    expect(dialog()!.textContent).toContain('Unit tests passed on b81d03e');
    expect(mergeButton()?.disabled).toBe(false);

    await clickOn(buttonWithText('View all changes', dialog()!));
    expect(worktreeMergeDialog.get()).toBeNull();
    expect(useFiles.getState().tabs).toContainEqual(expect.objectContaining({ path: TESTED.path, view: expect.objectContaining({ base: 'main' }) }));
});

test('after failed tests the button says Merge anyway, and it still merges', async () => {
    await ask({ result: { ...RUN, exitCode: 1 } });

    expect(dialog()!.textContent).toContain('Unit tests failed on b81d03e');
    await clickOn(buttonWithText('Merge anyway', dialog()!));
    await until(() => machine.requests('git.worktree-merge').length === 1);
});

test('says when the result is old, or when nothing ran', async () => {
    await ask({ result: { ...RUN, exitCode: 0, changed: true } });
    expect(dialog()!.textContent).toContain('Files changed since Unit tests passed');
    expect(dialog()!.textContent).toContain('The newest work is not tested.');

    await act(async () => worktreeMergeDialog.set(null));
    await ask({});
    expect(dialog()!.textContent).toContain('Not tested');
});

test('says that the tests still run, and how they went once they end while it is open', async () => {
    await ask({ pending: { state: 'running', launchId: 'tests', name: 'Unit tests' } });
    expect(dialog()!.textContent).toContain('Running Unit tests');

    machine.answer('git.worktree-list', () => ({ worktrees: [{ ...TESTED, tests: { result: { ...RUN, exitCode: 1 } } }] }));
    await act(async () => machine.emit('git.worktrees', { repo: '/work/atlas' }));
    await until(() => buttonWithText('Merge anyway', dialog()!) !== null);
});

test('a set says how the tests went per repository, and one left out no longer counts', async () => {
    const work = { changed: 0, untracked: 0, ahead: 1 };
    const members = [
        { label: 'api', main: '/work/atlas/api', path: '/worktrees/set/api', work, tests: { result: { ...RUN, exitCode: 0 } } },
        { label: 'web', main: '/work/atlas/web', path: '/worktrees/set/web', work, tests: { result: { ...RUN, exitCode: 1 } } }
    ];
    machine.answer('git.worktreeSets', () => ({ sets: [{ path: '/worktrees/set', branch: 'currency', members, skipped: [] }] }));
    await act(async () => worktreeSetMergeDialog.set({ folder: '/work/atlas', path: '/worktrees/set' }));
    await until(() => buttonWithText('Merge anyway') !== null);

    expect(dialog()!.textContent).toContain('Unit tests passed on b81d03e');
    expect(dialog()!.textContent).toContain('Unit tests failed on b81d03e');

    await clickOn(dialog()!.querySelector('[role="checkbox"][aria-label="web"]')!.closest('label'));
    await until(() => buttonWithText('Merge anyway') === null);
});

test('says why the worktrees could not be read', async () => {
    machine.answer('git.worktree-list', () => {
        throw new TransportError('timeout', 'The machine did not answer in time.');
    });
    await act(async () => worktreeMergeDialog.set({ folder: '/work/atlas', paths: [PARSER.path] }));

    await until(() => document.querySelector('[role="dialog"]')?.textContent?.includes('The machine did not answer in time.') === true);
    expect(mergeButton()?.disabled).toBe(true);
});
