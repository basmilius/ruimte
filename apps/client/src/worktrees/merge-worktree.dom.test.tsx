import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { Worktree } from '@ruimte/contracts';
import { act } from 'react';
import { TransportError } from '@/transport-api/transport';
import { worktreeMergeDialog } from '@/worktrees/dialogs';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const GONE: Worktree = { path: '/worktrees/lexer', branch: 'lexer', missing: true, work: { changed: 0, untracked: 0, ahead: 1 } };
const PARSER: Worktree = { path: '/worktrees/parser', branch: 'parser', work: { changed: 0, untracked: 0, ahead: 2 } };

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
    await act(async () => worktreeMergeDialog.set(null));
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

test('says why the worktrees could not be read', async () => {
    machine.answer('git.worktree-list', () => {
        throw new TransportError('timeout', 'The machine did not answer in time.');
    });
    await act(async () => worktreeMergeDialog.set({ folder: '/work/atlas', paths: [PARSER.path] }));

    await until(() => document.querySelector('[role="dialog"]')?.textContent?.includes('The machine did not answer in time.') === true);
    expect(mergeButton()?.disabled).toBe(true);
});
