import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { GitStatus, Worktree } from '@ruimte/contracts';
import { act } from 'react';
import { TransportError } from '@/transport-api/transport';
import { mergeWithToasts } from '@/worktrees/merge-toasts';
import type { MergeRun } from '@/worktrees/worktree-merge';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const FOLDER = '/work/atlas';
const LEXER: Worktree = { path: '/worktrees/lexer', branch: 'lexer', from: { branch: 'main', commit: 'abc' } };

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function status(branch: string, base: string | null = null): GitStatus {
    return {
        repo: true,
        root: null,
        branch,
        detached: false,
        upstream: null,
        ahead: 0,
        behind: 0,
        base,
        mergeBase: null,
        files: [],
        truncated: false,
        live: true
    };
}

/* Refuses the merge until the target was stashed, as git does while a file there is in the way. */
function refuseUntilStashed(): void {
    machine.answer('git.worktree-merge', ({ actionId }) => {
        if (machine.requests('git.action').length === 0) {
            throw new TransportError('merge-would-overwrite', 'Your local changes would be overwritten by merge.');
        }

        return { actionId, summary: 'Merged lexer.', output: '' };
    });
}

async function merge(run: MergeRun): Promise<void> {
    await act(async () => mergeWithToasts(machine, FOLDER, [run], () => undefined));
}

async function stashAndRetry(): Promise<void> {
    await until(() => buttonWithText('Stash and retry') !== null);
    await clickOn(buttonWithText('Stash and retry'));
    await until(() => document.body.textContent?.includes('Merged lexer.') === true);
}

beforeEach(async () => {
    localStorage.clear();
    machine = new FakeMachine();
    machine.answer('git.worktree-list', () => ({ worktrees: [LEXER] }));
    workspace = await openFakeWorkspace(machine, { views: [] }, { activeViewId: null, views: {} });
    page = mount();
    await page.renderApp();
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
});

test('stashes in the checkout of the branch a person merged into instead', async () => {
    machine.answer('git.status', () => status('feature'));
    refuseUntilStashed();
    await merge({ worktree: LEXER, payload: { repo: FOLDER, path: LEXER.path, strategy: 'squash', into: 'feature' } });
    await stashAndRetry();

    expect(machine.requests('git.action')).toMatchObject([{ cwd: FOLDER, kind: 'stash' }]);
    expect(machine.requests('git.worktree-merge').map((request) => request.into)).toEqual(['feature', 'feature']);
});

test('a worktree made by hand stashes where the base branch is checked out', async () => {
    const byHand: Worktree = { path: LEXER.path, branch: LEXER.branch };
    machine.answer('git.worktree-list', () => ({ worktrees: [byHand] }));
    machine.answer('git.status', () => status('main', 'origin/main'));
    refuseUntilStashed();
    await merge({ worktree: byHand, payload: { repo: FOLDER, path: byHand.path, strategy: 'squash' } });
    await stashAndRetry();

    expect(machine.requests('git.action')).toMatchObject([{ cwd: FOLDER, kind: 'stash' }]);
});

test('a repository of a set offers the same way out, in its own checkout', async () => {
    const api = `${FOLDER}/api`;
    machine.answer('git.status', () => status('main'));
    refuseUntilStashed();
    await merge({
        repo: 'api',
        worktree: { path: LEXER.path, branch: LEXER.branch },
        payload: { repo: api, path: LEXER.path, strategy: 'squash' }
    });
    await stashAndRetry();

    expect(machine.requests('git.action')).toMatchObject([{ cwd: api, kind: 'stash' }]);
});
