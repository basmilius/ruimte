import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test';
import { useChats } from '@adecore/agents-react/state';
import type { ChatInfo, Worktree } from '@ruimte/contracts';
import { act } from 'react';
import { worktreeLists } from '@/controllers/worktrees';
import { useLaunches } from '@/launches/state';
import { conflictsDialog } from '@/registry/conflicts-dialog';
import { useDocument } from '@/state/document';
import { useEndpoints } from '@/state/endpoints';
import { useFiles } from '@/state/files';
import { useGit } from '@/state/git';
import { endpointKey } from '@/state/keys';
import { useUi } from '@/state/ui';
import { newWorktreeChatDialog, worktreeMergeDialog, worktreeRemovalDialog } from '@/worktrees/dialogs';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { gitStatus } from '../../testing/project-fixtures';

const FOLDER = '/work/atlas';
const NOW = 1_760_000_000_000;
const RUN = { launchId: 'tests', name: 'Unit tests', endedAt: NOW - 240_000, commit: 'b81d03e0000', changed: false };
const SIZE = { files: 7, added: 212, deleted: 48 };

function tree(name: string, rest: Partial<Worktree> = {}): Worktree {
    return { path: `/trees/${name}`, branch: `agent/${name}`, nodeId: name, from: { branch: 'main', commit: 'abc' }, tests: {}, ...rest };
}

const TREES = [
    tree('import'),
    tree('totals', { size: SIZE, work: { changed: 1, untracked: 1, ahead: 3 }, tests: { result: { ...RUN, exitCode: 0 } } }),
    tree('limits', { tests: { result: { ...RUN, exitCode: 1 } } }),
    tree('session'),
    tree('copy'),
    tree('gone', { missing: true })
];
const CHATS: Record<string, { title: string; info: Partial<ChatInfo> }> = {
    import: { title: 'Import customers', info: { status: 'running', running: true, activeTurnId: 'turn-1' } },
    totals: { title: 'Round totals', info: { usage: { turns: 2, contextTokens: 0, contextWindow: 200_000, costUsd: 0 } } },
    limits: { title: 'Limit requests', info: {} },
    session: {
        title: 'Keep people signed in',
        info: {
            status: 'needs-you',
            running: true,
            requests: [{ requestId: 'q', itemId: 'q', kind: 'question', createdAt: NOW - 360_000 }]
        } as Partial<ChatInfo>
    }
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

async function open(worktrees: Worktree[], options: { thisMachine?: boolean } = {}): Promise<void> {
    if (options.thisMachine === true) {
        installDesktop();
    }

    machine.answer('git.worktree-list', () => ({ worktrees }));
    const views = Object.entries(CHATS).map(([id, { title }]) => ({ kind: 'chat', id, name: title, node: { provider: 'claude', cwd: `/trees/${id}` } }));
    workspace = await openFakeWorkspace(machine, { views } as never, { activeViewId: 'totals', views: {} }, {}, options);
    page = mount();
    await page.renderApp();
    await act(async () => {
        const endpointId = useEndpoints.getState().activeId;

        for (const [id, { info }] of Object.entries(CHATS)) {
            useChats.getState().status(endpointKey(endpointId, id), chatInfoOf(id, { cwd: `/trees/${id}`, ...info }));
        }

        useUi.getState().setPanel({ open: true, kind: 'git' });
    });
    const label = worktrees.length === 0 ? 'Worktrees' : `Worktrees ${worktrees.length}`;
    await until(() => buttonWithText(label) !== null);
    await clickOn(buttonWithText(label));
}

function group(name: string): HTMLElement | null {
    return document.querySelector<HTMLElement>(`section[aria-label="${name}"]`);
}

beforeEach(() => {
    setSystemTime(new Date(NOW));
    localStorage.clear();
    machine = new FakeMachine();
    machine.answer('git.repos', () => ({ repos: [{ path: FOLDER, label: 'atlas', kind: 'root' as const }], truncated: false }));
    machine.answer('git.status', () => gitStatus({ branch: 'main', upstream: null, files: [] }));
    machine.answer('git.log', () => ({ commits: [], cursor: null }));
    machine.answer('chat.attach', ({ chatId }) => ({ info: chatInfoOf(chatId, CHATS[chatId]?.info), items: [], seq: 0 }) as never);
});

afterEach(async () => {
    await act(async () => {
        useUi.getState().setPanel({ open: false, kind: 'git' });
        useGit.setState({ listMode: 'changes', foldedWorktreeGroups: [] });
        worktreeMergeDialog.set(null);
        worktreeRemovalDialog.set(null);
        conflictsDialog.set(null);
        newWorktreeChatDialog.set(false);
        useLaunches.setState(useLaunches.getInitialState(), true);
    });
    await page.unmount();
    workspace.close();
    removeDesktop();
    setSystemTime();
});

test('the worktrees stand in groups, what waits on a person first, each with its work, its size and its tests', async () => {
    await open(TREES);
    await until(() => group('Working') !== null && group('Needs you') !== null);

    expect([...document.querySelectorAll('section[aria-label]')].map((section) => section.getAttribute('aria-label'))).toEqual([
        'Panel',
        'Needs you',
        'Failed',
        'Finished',
        'Working',
        'No agent'
    ]);
    expect(group('Needs you')!.textContent).toContain('Keep people signed in');
    expect(group('Needs you')!.textContent).toContain('Asks a question');
    expect(group('Needs you')!.textContent).toContain('Not tested');
    expect(group('Failed')!.textContent).toContain('Unit tests failed on b81d03e');
    expect(group('Finished')!.textContent).toContain('agent/totals');
    expect(group('Finished')!.textContent).toContain('+212');
    expect(group('Finished')!.textContent).toContain('Unit tests passed on b81d03e');
    expect(group('Working')!.textContent).toContain('Import customers');
    expect(group('No agent')!.textContent).toContain('No agent works here');
});

test('a row merges, and one without its folder can only be removed', async () => {
    await open(TREES);
    await until(() => group('Finished') !== null && group('Working') !== null);
    await clickOn(buttonWithText('Merge…', group('Finished')!));
    expect(worktreeMergeDialog.get()).toEqual({ folder: FOLDER, paths: ['/trees/totals'] });

    const rows = [...group('No agent')!.querySelectorAll<HTMLElement>('.group\\/worktree')];
    const gone = rows.find((row) => row.textContent?.includes('Folder missing') || row.textContent?.includes('folder missing'))!;
    expect(buttonWithText('Merge…', gone)).toBeNull();
    expect(buttonWithText('View', gone)).toBeNull();
    await act(async () => worktreeMergeDialog.set(null));
    await clickOn(buttonWithText('Remove…', gone));
    expect(worktreeRemovalDialog.get()).toEqual({ folder: FOLDER, paths: ['/trees/gone'] });
});

test('View goes into the worktree and opens its changes, and the head there says whose work it is and how much', async () => {
    await open(TREES);
    await until(() => group('Finished') !== null && group('Working') !== null);
    await clickOn(buttonWithText('View', group('Finished')!));
    await until(() => group('Worktree') !== null);

    expect(group('Finished')).toBeNull();
    expect(group('Worktree')!.textContent).toContain('Round totals');
    expect(group('Worktree')!.textContent).toContain('7 files in 3 commits, 2 not committed');
    expect(group('Worktree')!.textContent).toContain('Unit tests passed on b81d03e');
    expect(group('Worktree')!.textContent).toContain('Nothing changed since.');
    const tab = useFiles.getState().tabs.find((candidate) => 'path' in candidate && candidate.path === '/trees/totals');
    expect(tab).toMatchObject({ view: { kind: 'diff', cwd: '/trees/totals', base: 'main' } });

    await clickOn(buttonWithText(`Worktrees ${TREES.length}`));
    await until(() => group('Finished') !== null);
});

function openedPages(): unknown[] {
    return useDocument.getState().views.flatMap((view) => (view.kind === 'browser' ? [view.url] : []));
}

test('Open in the head of a worktree shows what answers on its port', async () => {
    await open([tree('totals', { port: 4310 })], { thisMachine: true });
    await until(() => group('Finished') !== null);
    await clickOn(buttonWithText('View', group('Finished')!));
    await until(() => group('Worktree')?.textContent?.includes('Port 4310') === true);

    await clickOn(buttonWithText('Open', group('Worktree')!));
    await until(() => openedPages().length === 1);

    expect(openedPages()).toEqual(['http://localhost:4310']);
});

test('Open in the head of a worktree takes the address of the launch that runs there', async () => {
    const web = { id: 'web', name: 'Web', kind: 'service' as const, command: 'bun run dev', url: 'http://localhost:$PORT/shop', shared: false };
    await open([tree('totals', { port: 4310 })], { thisMachine: true });
    await until(() => group('Finished') !== null);
    await clickOn(buttonWithText('View', group('Finished')!));
    await until(() => group('Worktree')?.textContent?.includes('Port 4310') === true);

    const endpointId = useEndpoints.getState().activeId;
    await act(async () => {
        useLaunches.getState().setDocument(endpointId, 'project-atlas', { rev: 1, launches: [web], approved: [], worktrees: ['web'] });
        useLaunches.getState().setWorktreeStatus(endpointId, {
            projectId: 'project-atlas',
            launchId: 'web',
            sessionId: 'launch-web',
            kind: 'service',
            state: 'running',
            url: 'http://localhost:4310/shop',
            port: 4310,
            startedAt: NOW,
            endedAt: null,
            exitCode: null,
            stopped: false,
            worktree: '/trees/totals'
        });
    });
    await clickOn(buttonWithText('Open', group('Worktree')!));
    await until(() => openedPages().length === 1);

    expect(openedPages()).toEqual(['http://localhost:4310/shop']);
});

test('the port of a worktree on another machine has no Open', async () => {
    await open([tree('totals', { port: 4310 })]);
    await until(() => group('Finished') !== null);
    await clickOn(buttonWithText('View', group('Finished')!));
    await until(() => group('Worktree')?.textContent?.includes('Port 4310') === true);

    expect(buttonWithText('Open', group('Worktree')!)).toBeNull();
});

test('a merge that stopped halfway asks to be resolved instead of merged', async () => {
    await open([tree('totals', { work: { changed: 2, untracked: 0, ahead: 1, operation: 'merge' } })]);
    await until(() => group('Needs you') !== null);

    expect(group('Needs you')!.textContent).toContain('A merge waits on you');
    expect(buttonWithText('Merge…', group('Needs you')!)).toBeNull();
    await clickOn(buttonWithText('Resolve', group('Needs you')!));
    expect(conflictsDialog.get()).toEqual({ cwd: '/trees/totals' });
});

test('a group folds to its count, and a working agent takes one line once there are many', async () => {
    const many = Array.from({ length: 7 }, (_, index) => tree(`copy-${index}`));
    await open([tree('import', { size: SIZE }), ...many]);
    await until(() => group('Working') !== null);
    expect(group('Working')!.textContent).toContain('+212');
    expect(group('Working')!.textContent).not.toContain('Not tested');

    await clickOn(group('No agent')!.querySelector<HTMLElement>('button[aria-expanded]'));
    expect(group('No agent')!.textContent).toBe('No agent7');
});

test('without worktrees the panel says what one is for and starts a chat in one', async () => {
    await open([]);
    await until(() => document.body.textContent?.includes('No worktrees') === true);
    await clickOn(buttonWithText('New chat in worktree…'));
    expect(newWorktreeChatDialog.isOpen()).toBe(true);
});

test('while the machine is out of reach the list stays and nothing on it can be asked', async () => {
    await open(TREES);
    await until(() => group('Finished') !== null);
    await act(async () => {
        machine.blink();
        worktreeLists.reload(useEndpoints.getState().activeId, FOLDER);
    });

    expect(group('Finished')!.textContent).toContain('Unit tests passed on b81d03e');
    expect(buttonWithText('Merge…', group('Finished')!)?.disabled).toBe(true);
    expect(buttonWithText('New chat in worktree…')?.disabled).toBe(true);
});
