import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { Worktree, WorktreeSet } from '@ruimte/contracts';
import { act } from 'react';
import { TransportError } from '@/transport-api/transport';
import { worktreeRemovalDialog, worktreeSetRemovalDialog } from '@/worktrees/dialogs';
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
    await act(async () => {
        worktreeRemovalDialog.set(null);
        worktreeSetRemovalDialog.set(null);
    });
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

test('work that appears in a worktree shown as clean asks again, also beside one that goes with its work', async () => {
    const holding: Worktree = { ...CLEAN, path: '/worktrees/lexer', branch: 'lexer', work: { changed: 1, untracked: 0, ahead: 0 } };
    let left = [holding, CLEAN];
    machine.answer('git.worktree-list', () => ({ worktrees: left }));
    machine.answer('git.worktree-remove', ({ path, force }) => {
        if (path === CLEAN.path && force !== true) {
            left = [{ ...CLEAN, work: { changed: 0, untracked: 2, ahead: 0 } }];
            throw new TransportError('worktree-has-work', 'parser holds 2 new files.');
        }

        left = left.filter((worktree) => worktree.path !== path);

        return { branchDeleted: true };
    });
    await act(async () => worktreeRemovalDialog.set({ folder: '/work/atlas', paths: [holding.path, CLEAN.path] }));
    await until(() => buttonWithText('Remove anyway')?.disabled === false);
    await clickOn(buttonWithText('Remove anyway'));

    await until(() => document.body.textContent?.includes('2 new files') === true);
    expect(left.map((worktree) => worktree.path)).toEqual([CLEAN.path]);

    await until(() => buttonWithText('Remove anyway')?.disabled === false);
    await clickOn(buttonWithText('Remove anyway'));
    await until(() => left.length === 0);
});

describe('a worktree set', () => {
    const SET: WorktreeSet = {
        path: '/worktrees/set',
        branch: 'currency',
        members: [{ label: 'api', main: '/work/atlas/api', path: '/worktrees/set/api', work: { changed: 0, untracked: 0, ahead: 0 } }],
        skipped: []
    };

    const ask = async (): Promise<void> => {
        await act(async () => worktreeSetRemovalDialog.set({ folder: '/work/atlas', path: SET.path }));
        await until(() => buttonWithText('Remove anyway')?.disabled === false);
    };

    test('names the files outside its repositories, and takes them only with force', async () => {
        machine.answer('git.worktreeSets', ({ loose }) => ({ sets: [{ ...SET, ...(loose === true ? { loose: { files: 3, unreadable: [] } } : {}) }] }));
        machine.answer('git.worktreeSetRemove', () => ({}));
        await ask();
        expect(document.body.textContent).toContain('3 files outside every repository');

        await clickOn(buttonWithText('Remove anyway'));
        await until(() => machine.requests('git.worktreeSetRemove').length === 1);
        expect(machine.requests('git.worktreeSetRemove')[0]?.force).toBe(true);
    });

    test('asks again when it holds more than the question named', async () => {
        let files = 1;
        machine.answer('git.worktreeSets', () => ({ sets: [{ ...SET, loose: { files, unreadable: [] } }] }));
        machine.answer('git.worktreeSetRemove', () => ({}));
        await ask();
        files = 4;
        await clickOn(buttonWithText('Remove anyway'));

        await until(() => document.body.textContent?.includes('4 files outside every repository') === true);
        expect(machine.requests('git.worktreeSetRemove')).toHaveLength(0);

        await until(() => buttonWithText('Remove anyway')?.disabled === false);
        await clickOn(buttonWithText('Remove anyway'));
        await until(() => machine.requests('git.worktreeSetRemove').length === 1);
    });
});
