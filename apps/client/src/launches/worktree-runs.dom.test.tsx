import { afterEach, beforeEach, expect, test } from 'bun:test';
import { REQUEST_SCHEMAS, type LaunchApproval, type LaunchesDocument, type LaunchStatus, type RequestType } from '@ruimte/contracts';
import { act } from 'react';
import { startLaunchApprovalWatch } from '@/launches/approval-watch';
import { useLaunches } from '@/launches/state';
import { startLaunchWatch } from '@/launches/watch';
import { useLaunchApprovals } from '@/state/launch-approvals';
import { useToasts } from '@/state/toasts';
import { useUi } from '@/state/ui';
import { menuItem } from '../../testing/canvas-page';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { everything } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas } from '../../testing/project-fixtures';

const PROJECT_ID = 'project-atlas';
const MAIN = emptyCanvas();
const APPROVE = 'Approve for worktrees';

const DOCUMENT: LaunchesDocument = {
    rev: 1,
    launches: [
        { id: 'web', name: 'Web', kind: 'service', command: 'bun run dev', url: 'http://localhost:$PORT', shared: false },
        { id: 'docs', name: 'Docs', kind: 'service', command: 'bun run docs', shared: false }
    ],
    approved: ['web', 'docs'],
    worktrees: ['docs']
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let stops: (() => void)[];

function run(branch: string, port: number, over: Partial<LaunchStatus> = {}): LaunchStatus {
    return {
        projectId: PROJECT_ID,
        launchId: 'web',
        sessionId: `launch:web:${branch}`,
        kind: 'service',
        state: 'running',
        url: `http://localhost:${port}`,
        port,
        pid: port,
        startedAt: 1,
        endedAt: null,
        exitCode: null,
        stopped: false,
        worktree: `/worktrees/${branch}`,
        ...over
    } as LaunchStatus;
}

async function open(shown = 'Launch Web'): Promise<void> {
    workspace = await openFakeWorkspace(machine, { views: [MAIN] } as never, { activeViewId: MAIN.id, views: {} });
    page = mount();
    await page.renderApp();
    // The client's boot starts these beside every other; the harness renders the window alone.
    stops = [startLaunchWatch(), startLaunchApprovalWatch()];
    await act(async () => useUi.getState().setPanel({ open: true, kind: 'launches' }));
    await until(() => page.host.querySelector(`button[aria-label="${shown}"]`) !== null);
}

async function openMenu(): Promise<void> {
    await clickOn(page.host.querySelector<HTMLButtonElement>('button[aria-label="Launches"][aria-haspopup="menu"]'));
    await until(() => document.querySelector('[role="menu"]') !== null);
}

beforeEach(() => {
    machine = new FakeMachine();
    machine.answer('launches.read', () => DOCUMENT);
});

afterEach(async () => {
    for (const stop of stops) {
        stop();
    }

    await act(async () => useUi.getState().setPanel({ open: false, kind: 'launches' }));
    await act(async () => useLaunchApprovals.getState().forget('fake-machine'));
    await page.unmount();
    workspace.close();
    useLaunches.setState(useLaunches.getInitialState(), true);
    useToasts.setState(useToasts.getInitialState(), true);
});

test('one launch runs in two worktrees side by side, and each stops on its own', async () => {
    machine.answer('launch.list', () => ({ launches: [run('pricing', 4311)], worktrees: [run('checkout', 4310), run('pricing', 4311)] }));
    await open();
    await openMenu();
    await until(() => everything().includes('In worktrees'));

    expect(document.querySelector('[aria-label="Web in checkout"]')).not.toBeNull();
    expect(document.querySelector('[aria-label="Web in pricing"]')).not.toBeNull();
    // Nothing runs in the project folder, so the launch itself still offers a start there.
    expect(document.querySelector('[role="menu"] [aria-label="Launch Web"]')).not.toBeNull();

    await clickOn(document.querySelector<HTMLElement>('[aria-label="Web in checkout"] [aria-label="Stop Web"]'));
    await until(() => machine.requests('launch.stop').length === 1);

    expect(machine.requests('launch.stop')).toEqual([{ projectId: PROJECT_ID, launchId: 'web', force: false, worktree: '/worktrees/checkout' }]);
});

test('the panel shows the run a person picks with the address of its own port', async () => {
    await open();
    await act(async () => {
        machine.emit('launch.status', run('checkout', 4310));
        machine.emit('launch.worktreeStatus', run('checkout', 4310));
    });
    await openMenu();
    await until(() => document.querySelector('[aria-label="Web in checkout"]') !== null);
    await clickOn(document.querySelector<HTMLElement>('[aria-label="Web in checkout"] [role="menuitem"]'));

    await until(() => (page.host.textContent ?? '').includes('localhost:4310'));
    expect(page.host.textContent).toContain('in checkout');
    expect(page.host.querySelector('button[aria-label="Stop Web"]')).not.toBeNull();
    expect(page.host.querySelector('button[aria-label="Restart Web"]')).toBeNull();
});

test('a run that fails in a worktree says which one, and offers no start in the project folder', async () => {
    await open();
    await act(async () => machine.emit('launch.worktreeStatus', run('checkout', 4310)));
    await act(async () => machine.emit('launch.worktreeStatus', run('checkout', 4310, { state: 'exited', exitCode: 1, endedAt: 1001 })));

    const toast = useToasts.getState().toasts.find((candidate) => candidate.title === 'Web stopped');
    expect(toast?.description).toContain('in the worktree checkout');
    expect(toast?.actions?.map((action) => action.label)).toEqual(['Show output', 'Add to chat']);
});

test('a person approves a launch for worktrees in the menu', async () => {
    await open();
    await openMenu();
    await clickOn(menuItem(APPROVE));
    await until(() => everything().includes('Agents may start an approved launch in their own worktree.'));

    const row = (name: string) =>
        [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
            (item) => item.textContent?.startsWith(name + 'bun') === true || item.textContent === `${name}approved`
        );
    expect(row('Docs')?.textContent).toBe('Docsapproved');
    expect(row('Web')?.textContent).toBe('Webbun run dev');

    await clickOn(row('Web') ?? null);
    await until(() => machine.requests('launch.approveWorktrees').length === 1);

    expect(machine.requests('launch.approveWorktrees')).toEqual([{ projectId: PROJECT_ID, launchId: 'web' }]);
});

test('a machine that runs a launch in one place shows its run on the launch itself, and no approval for worktrees', async () => {
    machine.answersOnly(Object.keys(REQUEST_SCHEMAS).filter((type) => type !== 'launch.approveWorktrees') as RequestType[]);
    machine.answer('launch.list', () => ({ launches: [run('checkout', 4310)] }));
    await open('Restart Web');
    await openMenu();

    expect(menuItem(APPROVE)).toBeNull();
    expect(everything()).not.toContain('In worktrees');
});

test('the card for a start in a worktree names it and says what a yes covers', async () => {
    const card: LaunchApproval = {
        requestId: 'card-1',
        projectId: PROJECT_ID,
        launchId: 'web',
        name: 'Web',
        held: [{ launchId: 'web', name: 'Web', command: 'bun run dev', cwd: '/worktrees/checkout', env: { PORT: '4310' } }],
        restart: false,
        changed: false,
        createdAt: 1,
        expiresAt: 2,
        worktree: '/worktrees/checkout'
    };
    await open();
    await act(async () => machine.emit('launch.approvals', { approvals: [card] }));

    await until(() => everything().includes('Run Web in the worktree checkout?'));
    expect(everything()).toContain('Agents may then start it in every worktree of this project.');
});
