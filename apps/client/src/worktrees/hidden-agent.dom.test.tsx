import { afterEach, beforeEach, expect, test } from 'bun:test';
import { EMPTY_DRAFT, readDraft, writeDraft } from '@adecore/agents-react/chat';
import { useChats } from '@adecore/agents-react/state';
import type { ChatInfo, Task, Worktree } from '@ruimte/contracts';
import { act } from 'react';
import { useChatChooser } from '@/chat-offer/chat-chooser';
import { sendOffer, type SelectionOffer } from '@/chat-offer/selection-to-chat';
import { useEndpoints } from '@/state/endpoints';
import { useGit } from '@/state/git';
import { endpointKey } from '@/state/keys';
import { useTasks } from '@/state/tasks';
import { useUi } from '@/state/ui';
import { TransportError } from '@/transport-api/transport';
import { worktreeMergeDialog } from '@/worktrees/dialogs';
import { mergeWithToasts } from '@/worktrees/merge-toasts';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, everything, menuItem } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { taskOf } from '../../testing/task';

const FOLDER = '/work/atlas';
const TREE: Worktree = {
    path: '/trees/import',
    branch: 'agent/import',
    nodeId: 'importer',
    from: { branch: 'main', commit: 'abc' },
    work: { changed: 0, untracked: 0, ahead: 2 }
};
const OPENER = { kind: 'chat', id: 'opener', name: 'Checkout cleanup', node: { provider: 'claude' } };
const TASK = taskOf('task-1', { projectId: 'project-atlas', parentId: 'opener', childId: 'importer', title: 'Import customers' });
const AT_WORK: Partial<ChatInfo> = { cwd: TREE.path, status: 'running', running: true, activeTurnId: 'turn-1' };
const OFFER: SelectionOffer = { block: 'Rename this.', label: '1 comment', source: { folder: TREE.path } };

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

/* The project with one chat in a view and the agent it opened, which stands in no view. */
async function openWith(task: Partial<Task> = {}, info: Partial<ChatInfo> = AT_WORK): Promise<void> {
    const chats = [chatInfoOf('opener'), chatInfoOf('importer', info)];
    machine.answer('chat.attach', ({ chatId }) => ({ info: chats.find((chat) => chat.chatId === chatId) ?? chatInfoOf(chatId), items: [], seq: 0 }) as never);
    workspace = await openFakeWorkspace(machine, { views: [OPENER] } as never, { activeViewId: OPENER.id, views: {} });
    page = mount();
    await page.renderApp();
    await act(async () => {
        const endpointId = useEndpoints.getState().activeId;
        useTasks.getState().putTask(endpointId, { ...TASK, ...task });

        for (const chat of chats) {
            useChats.getState().status(endpointKey(endpointId, chat.chatId), chat);
        }
    });
}

function dialog(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[role="dialog"]');
}

async function merge(): Promise<void> {
    await act(async () =>
        mergeWithToasts(machine, FOLDER, [{ worktree: TREE, payload: { repo: FOLDER, path: TREE.path, strategy: 'squash' } }], () => undefined)
    );
}

beforeEach(() => {
    localStorage.clear();
    machine = new FakeMachine();
    machine.answer('git.worktree-list', () => ({ worktrees: [TREE] }));
    machine.answer('git.worktree-merge', ({ actionId }) => ({ actionId, summary: 'Merged agent/import.', output: '' }));
});

afterEach(async () => {
    await act(async () => {
        worktreeMergeDialog.set(null);
        useChatChooser.getState().close();
        useUi.getState().setPanel({ open: false, kind: 'git' });
        useGit.getState().setListMode('changes');
        writeDraft('importer', EMPTY_DRAFT);
        writeDraft('opener', EMPTY_DRAFT);
    });
    await page.unmount();
    workspace.close();
    useTasks.setState({ byEndpoint: {} });
});

test('the merge dialog names a working agent that stands in no view, stops it and opens its chat', async () => {
    await openWith();
    await act(async () => worktreeMergeDialog.set({ folder: FOLDER, paths: [TREE.path] }));
    await until(() => dialog()?.textContent?.includes('Import customers is still working.') === true);
    expect(dialog()!.querySelector<HTMLInputElement>('input:not([type="checkbox"])')?.value).toBe('Import customers: work of the agent');

    await clickOn(buttonWithText('Open chat', dialog()!));
    await until(() => dialog()?.textContent?.includes('Opened by Checkout cleanup') === true);
    expect(worktreeMergeDialog.get()).toBeNull();

    await act(async () => worktreeMergeDialog.set({ folder: FOLDER, paths: [TREE.path] }));
    await until(() => buttonWithText('Stop and merge')?.disabled === false);
    await clickOn(buttonWithText('Stop and merge'));
    await until(() => machine.requests('git.worktree-merge').length > 0);

    expect(machine.requests('git.worktree-merge')[0]).toMatchObject({ path: TREE.path, stopAgent: true });
});

test('the worktree list names the agent and opens its chat', async () => {
    machine.answer('git.repos', () => ({ repos: [{ path: FOLDER, label: 'atlas', kind: 'root' as const }], truncated: false }));
    machine.answer('git.log', () => ({ commits: [], cursor: null }));
    machine.answer('git.status', () => ({
        repo: true,
        root: null,
        branch: 'main',
        detached: false,
        upstream: null,
        ahead: 0,
        behind: 0,
        base: null,
        mergeBase: null,
        files: [],
        truncated: false,
        live: true
    }));
    await openWith();
    await act(async () => useUi.getState().setPanel({ open: true, kind: 'git' }));
    await until(() => buttonWithText('Worktrees 1') !== null);
    await clickOn(buttonWithText('Worktrees 1'));
    await until(() => buttonWithText('Import customers') !== null);
    expect(document.querySelector('section[aria-label="Working"]')?.textContent).toContain('agent/import');

    await clickOn(document.querySelector('[aria-label="Worktree actions"]'));
    await until(() => menuItem('Open chat') !== null);
    await clickOn(menuItem('Open chat'));
    await until(() => dialog()?.textContent?.includes('Opened by Checkout cleanup') === true);
});

test('text for the agent waits in its own draft, and nobody is sent anything', async () => {
    await openWith({ status: 'done', settledAt: 2 }, { cwd: TREE.path });
    await act(async () => useChatChooser.getState().open(OFFER, { x: 0, y: 0 }));
    await until(() => menuItem('Import customers') !== null);
    await clickOn(menuItem('Import customers'));
    await until(() => dialog()?.querySelector('[contenteditable="true"], textarea') != null);

    expect(readDraft('importer').text).toContain('Rename this.');
    expect(machine.requests('chat.send')).toEqual([]);
});

test('text for an agent that was stopped goes to the chat that opened it, with the name of the agent', async () => {
    await openWith({ status: 'cancelled', settledAt: 2 }, { cwd: TREE.path });
    await act(async () => sendOffer('importer', OFFER));

    expect(readDraft('importer').text).toBe('');
    expect(readDraft('opener').text).toBe('About the work of the agent "Import customers":\n\nRename this.\n\n');
    expect(machine.requests('chat.send')).toEqual([]);
});

test('a merge refused for a working agent names it and offers to stop it', async () => {
    await openWith();
    machine.answer('git.worktree-merge', ({ actionId, stopAgent }) => {
        if (stopAgent !== true) {
            throw new TransportError('agent-working', 'An agent is still working in agent/import. Stop it first.');
        }

        return { actionId, summary: 'Merged agent/import.', output: '' };
    });
    await merge();
    await until(() => everything().includes('Import customers is still working in it.'));
    await clickOn(buttonWithText('Stop and merge'));
    await until(() => everything().includes('Merged agent/import.'));

    expect(machine.requests('git.worktree-merge').map((request) => request.stopAgent ?? false)).toEqual([false, true]);
});

test('a conflict goes to the draft of the agent that did the work', async () => {
    await openWith({ status: 'done', settledAt: 2 }, { cwd: TREE.path });
    machine.answer('git.worktree-merge', ({ actionId }) => ({
        actionId,
        summary: 'Merging agent/import stopped on conflicts.',
        output: '',
        into: 'main',
        cwd: FOLDER,
        conflicts: ['src/cart.ts']
    }));
    await merge();
    await until(() => buttonWithText('Add to draft') !== null);
    expect(buttonWithText('Resolve')).not.toBeNull();
    await clickOn(buttonWithText('Add to draft'));

    expect(readDraft('importer').text).toContain('Merging agent/import into main stopped on conflicts in src/cart.ts.');
    expect(machine.requests('chat.send')).toEqual([]);
});
