import { afterEach, beforeEach, expect, test } from 'bun:test';
import { REQUEST_SCHEMAS, type LaunchesDocument, type RequestType } from '@ruimte/contracts';
import { act } from 'react';
import { useLaunches } from '@/launches/state';
import { useUi } from '@/state/ui';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { everything } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas } from '../../testing/project-fixtures';

const PROJECT_ID = 'project-atlas';
const MAIN = emptyCanvas();
const BEFORE = 'Before a worktree chat starts';
const AFTER = 'After a worktree chat finishes';

const DOCUMENT: LaunchesDocument = {
    rev: 1,
    launches: [{ id: 'install', name: 'Install', kind: 'task', command: 'bun install', shared: false }],
    approved: []
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function menuItem(text: string): HTMLElement | null {
    const items = [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')];

    return items.find((item) => item.textContent?.includes(text)) ?? null;
}

async function openMenu(): Promise<void> {
    workspace = await openFakeWorkspace(machine, { views: [MAIN] } as never, { activeViewId: MAIN.id, views: {} });
    page = mount();
    await page.renderApp();
    await act(async () => useUi.getState().setPanel({ open: true, kind: 'launches' }));
    await until(() => page.host.querySelector('button[aria-label="Launch Install"]') !== null);
    await clickOn(page.host.querySelector<HTMLButtonElement>('button[aria-label="Launches"][aria-haspopup="menu"]'));
    await until(() => menuItem(AFTER) !== null);
}

beforeEach(() => {
    machine = new FakeMachine();
});

afterEach(async () => {
    await act(async () => useUi.getState().setPanel({ open: false, kind: 'launches' }));
    await page.unmount();
    workspace.close();
    useLaunches.setState(useLaunches.getInitialState(), true);
});

test('a person picks the task that prepares a new worktree', async () => {
    machine.answer('launches.read', () => DOCUMENT);
    await openMenu();

    await clickOn(menuItem(BEFORE));
    await until(() => everything().includes('the chat waits until it ends'));
    await clickOn(document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')[1] ?? null);
    await until(() => machine.requests('launch.beforeStart').length === 1);

    expect(machine.requests('launch.beforeStart')).toEqual([{ projectId: PROJECT_ID, launchId: 'install' }]);
    expect(machine.requests('launches.afterSettle')).toEqual([]);
});

test('a chosen task whose command changed asks for approval again', async () => {
    machine.answer('launches.read', () => ({ ...DOCUMENT, beforeStart: { launchId: 'install', approved: false } }));
    await openMenu();

    await clickOn(menuItem('Approve Install for worktrees again'));
    await until(() => machine.requests('launch.beforeStart').length === 1);

    expect(machine.requests('launch.beforeStart')).toEqual([{ projectId: PROJECT_ID, launchId: 'install' }]);
});

test('a machine that prepares no worktrees offers only the task for after a chat', async () => {
    machine.answersOnly(Object.keys(REQUEST_SCHEMAS).filter((type) => type !== 'launch.beforeStart') as RequestType[]);
    machine.answer('launches.read', () => DOCUMENT);
    await openMenu();

    expect(menuItem(BEFORE)).toBeNull();
});
