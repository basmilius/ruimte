import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { Worktree } from '@ruimte/contracts';
import { act } from 'react';
import { TransportError } from '@/transport-api/transport';
import { worktreeRemovalDialog } from '@/worktrees/dialogs';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const FORGOTTEN: Worktree = { path: '/worktrees/lexer', branch: 'lexer', missing: true, work: { changed: 0, untracked: 0, ahead: 1 } };
const CLEAN: Worktree = { path: '/worktrees/parser', branch: 'parser', work: { changed: 0, untracked: 0, ahead: 0 } };
const REFUSAL = 'Git no longer knows the worktree of lexer, but its folder is still at /worktrees/lexer.';

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

beforeEach(async () => {
    localStorage.clear();
    machine = new FakeMachine();
    machine.answer('git.worktree-list', () => ({ worktrees: [FORGOTTEN, CLEAN] }));
    machine.answer('git.worktree-remove', ({ path }) => {
        if (path === FORGOTTEN.path) {
            throw new TransportError('worktree-refused', REFUSAL);
        }

        return { branchDeleted: true };
    });
    workspace = await openFakeWorkspace(machine, { views: [] }, { activeViewId: null, views: {} });
    page = mount();
    await page.renderApp();
});

afterEach(async () => {
    await act(async () => worktreeRemovalDialog.set(null));
    await page.unmount();
    workspace.close();
});

test('a worktree whose folder has to go by hand is named, and the other ones are removed', async () => {
    await act(async () => worktreeRemovalDialog.set({ folder: '/work/atlas', paths: [FORGOTTEN.path, CLEAN.path] }));
    await until(() => buttonWithText('Remove anyway')?.disabled === false);
    await clickOn(buttonWithText('Remove anyway'));

    await until(() => machine.requests('git.worktree-remove').length === 2);
    await until(() => document.body.textContent?.includes(REFUSAL) === true && document.body.textContent.includes('Removed worktree parser'));
    expect(machine.requests('git.worktree-remove').map((request) => request.path)).toEqual([FORGOTTEN.path, CLEAN.path]);
    await until(() => buttonWithText('Remove anyway') === null);
});

test('counts only the worktree asked about, and leaves out what an older machine answers beside it', async () => {
    await act(async () => worktreeRemovalDialog.set({ folder: '/work/atlas', paths: [CLEAN.path] }));
    await until(() => document.body.textContent?.includes('Remove worktree parser?') === true);

    expect(machine.requests('git.worktree-list').filter((request) => request.inspect)).toEqual([{ repo: '/work/atlas', inspect: true, paths: [CLEAN.path] }]);
    await clickOn(buttonWithText('Remove'));
    await until(() => machine.requests('git.worktree-remove').length === 1);
    expect(machine.requests('git.worktree-remove')[0]?.path).toBe(CLEAN.path);
});

test('removes the detached worktree that was picked, not the first one listed', async () => {
    const work = { changed: 1, untracked: 0, ahead: 0 };
    machine.answer('git.worktree-list', () => ({
        worktrees: [
            { path: '/worktrees/first', branch: '(detached)', work },
            { path: '/worktrees/second', branch: '(detached)', work }
        ]
    }));
    await act(async () => worktreeRemovalDialog.set({ folder: '/work/atlas', paths: ['/worktrees/second'] }));
    await until(() => buttonWithText('Remove anyway')?.disabled === false);
    await clickOn(buttonWithText('Remove anyway'));

    await until(() => machine.requests('git.worktree-remove').length === 1);
    expect(machine.requests('git.worktree-remove')[0]?.path).toBe('/worktrees/second');
});

test('stopping an agent halfway through a group goes on with the worktrees that are left', async () => {
    const lexer: Worktree = { ...CLEAN, path: '/worktrees/lexer', branch: 'lexer' };
    let left = [lexer, CLEAN];
    machine.answer('git.worktree-list', () => ({ worktrees: left }));
    machine.answer('git.worktree-remove', ({ path, stopAgent }) => {
        if (path === CLEAN.path && stopAgent !== true) {
            throw new TransportError('agent-working', '1 agent is still working in parser.');
        }

        left = left.filter((worktree) => worktree.path !== path);

        return { branchDeleted: true };
    });
    await act(async () => worktreeRemovalDialog.set({ folder: '/work/atlas', paths: [lexer.path, CLEAN.path] }));
    await until(() => buttonWithText('Remove')?.disabled === false);
    await clickOn(buttonWithText('Remove'));
    await until(() => buttonWithText('Stop agent and remove')?.disabled === false);
    await clickOn(buttonWithText('Stop agent and remove'));

    await until(() => document.body.textContent?.includes('Removed worktree parser') === true);
    expect(machine.requests('git.worktree-remove').map((request) => request.path)).toEqual([lexer.path, CLEAN.path, CLEAN.path]);
});

test('a worktree the machine no longer has is already gone', async () => {
    machine.answer('git.worktree-list', () => ({ worktrees: [] }));
    await act(async () => worktreeRemovalDialog.set({ folder: '/work/atlas', paths: ['/worktrees/gone'] }));

    await until(() => document.body.textContent?.includes('This worktree is already gone.') === true);
});
