import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { REQUEST_SCHEMAS, type LaunchApproval, type LaunchHeld, type LaunchStartResult, type RequestType } from '@ruimte/contracts';
import { act } from 'react';
import { startLaunchApprovalWatch } from '@/launches/approval-watch';
import { useLaunchApprovals } from '@/state/launch-approvals';
import { useUi } from '@/state/ui';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, everything } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas } from '../../testing/project-fixtures';

const ENDPOINT_ID = 'fake-machine';
const PROJECT_ID = 'project-atlas';
const MAIN = emptyCanvas();

const HELD: LaunchHeld = { launchId: 'dev', command: 'bun run dev', cwd: '/work/atlas', env: { PORT: '5173' }, name: 'Dev' };

const CARD: LaunchApproval = {
    requestId: 'card-1',
    projectId: PROJECT_ID,
    launchId: 'dev',
    name: 'Dev',
    held: [HELD],
    restart: false,
    changed: false,
    createdAt: 1,
    expiresAt: 2
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let stopWatch: () => void;

function text(): string {
    return page.host.textContent ?? '';
}

function startButton(): HTMLButtonElement | null {
    return page.host.querySelector<HTMLButtonElement>('button[aria-label="Launch Dev"]');
}

async function open(): Promise<void> {
    workspace = await openFakeWorkspace(machine, { views: [MAIN] }, { activeViewId: MAIN.id, views: {} });
    page = mount();
    await page.renderApp();
    // The client's boot starts this watch beside every other; the harness renders the window alone.
    stopWatch = startLaunchApprovalWatch();
    await act(async () => useUi.getState().setPanel({ open: true, kind: 'launches' }));
    await until(() => startButton() !== null);
}

beforeEach(() => {
    machine = new FakeMachine();
    machine.answer('launches.read', () => ({
        rev: 1,
        launches: [{ id: 'dev', name: 'Dev', kind: 'service' as const, command: 'bun run dev', url: 'http://localhost:5173', shared: false }],
        approved: []
    }));
});

afterEach(async () => {
    stopWatch();
    await act(async () => useUi.getState().setPanel({ open: false, kind: 'launches' }));
    await act(async () => useLaunchApprovals.getState().forget(ENDPOINT_ID));
    await page.unmount();
    workspace.close();
});

describe('a held launch', () => {
    test("a person's start raises the card in the prompt stack, and its yes approves it over the wire", async () => {
        machine.answer('launch.start', (): LaunchStartResult => {
            machine.emit('launch.approvals', { approvals: [CARD] });

            return { outcome: 'held', held: [HELD], requestId: CARD.requestId };
        });
        machine.answer('launch.approve', () => {
            machine.emit('launch.approvals', { approvals: [] });

            return { accepted: true, start: { outcome: 'started' as const } };
        });
        await open();

        await clickOn(startButton());
        await until(() => text().includes('Run Dev on this machine?'));

        expect(text()).toContain('Launches');
        expect(text()).toContain('/work/atlas $ bun run dev');
        expect(text()).toContain('PORT=5173');
        expect(machine.requests('launch.start')).toEqual([{ projectId: PROJECT_ID, launchId: 'dev' }]);
        // The card asks; the chip opens no popover of its own beside it.
        expect(everything()).not.toContain('Run a command from the project file?');

        await clickOn(buttonWithText('Approve and start'));
        await until(() => machine.requests('launch.approve').length === 1);

        expect(machine.requests('launch.approve')).toEqual([{ requestId: CARD.requestId }]);
        await until(() => !text().includes('Run Dev on this machine?'));
        // The yes went to the card; no start carried an approval of its own.
        expect(machine.requests('launch.start').every((payload) => payload.approve !== true)).toBe(true);
    });

    test('Not now declines the card and starts nothing', async () => {
        machine.answer('launch.decline', () => ({ accepted: true }));
        await open();
        await act(async () => machine.emit('launch.approvals', { approvals: [CARD] }));
        await until(() => text().includes('Run Dev on this machine?'));

        await clickOn(buttonWithText('Not now'));
        await until(() => machine.requests('launch.decline').length === 1);

        expect(machine.requests('launch.decline')).toEqual([{ requestId: CARD.requestId }]);
        expect(machine.requests('launch.approve')).toEqual([]);
    });

    test('a machine before the cards asks in a dialog that names what runs, and its yes starts with the approval', async () => {
        machine.answersOnly(Object.keys(REQUEST_SCHEMAS).filter((type) => !type.startsWith('launch.approv') && type !== 'launch.decline') as RequestType[]);
        machine.answer('launch.start', ({ approve }): LaunchStartResult => (approve === true ? { outcome: 'started' } : { outcome: 'held', held: [HELD] }));
        await open();

        await clickOn(startButton());
        // The dialog stands over the window, outside the workspace's own tree.
        await until(() => everything().includes('Run a command from the project file?'));

        expect(everything()).toContain('/work/atlas $ bun run dev');
        await clickOn(buttonWithText('Launch'));
        await until(() => machine.requests('launch.start').length === 2);

        expect(machine.requests('launch.start').at(-1)).toEqual({ projectId: PROJECT_ID, launchId: 'dev', approve: true, replace: false });
        expect(machine.requests('launch.approve')).toEqual([]);
    });
});
