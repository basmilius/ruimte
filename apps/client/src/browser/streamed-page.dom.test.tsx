import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { BrowserInfo, LaunchStatus, ProjectCanvasView } from '@ruimte/contracts';
import { act } from 'react';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonNamed, everything } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

/* A page the machine runs and only sends pictures of, which is how the web app and a phone show one. */
const URL_OF_PAGE = 'http://localhost:5199/orders';
const VIEW: ProjectCanvasView = {
    kind: 'canvas',
    id: 'main',
    name: 'Main',
    nodes: [{ id: 'page', kind: 'browser', title: 'Shop', url: URL_OF_PAGE, x: 0, y: 0, w: 640, h: 420 }],
    texts: [],
    edges: [],
    layouts: []
};
const INFO: BrowserInfo = { browserId: 'page', url: URL_OF_PAGE, title: 'Shop', loading: false, canGoBack: false, canGoForward: false, error: null };
const STARTING: LaunchStatus = {
    projectId: 'project-atlas',
    launchId: 'web',
    sessionId: 'launch-web',
    kind: 'service',
    state: 'starting',
    exitCode: null,
    startedAt: 1_000,
    endedAt: null,
    port: 5199,
    url: 'http://localhost:5199',
    stopped: false
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

beforeEach(async () => {
    machine = new FakeMachine();
    // Never open, so nothing asks for the pictures of a machine that is not there.
    machine.answer('browser.open', () => new Promise<never>(() => undefined));
    machine.answer('browser.navigate', () => INFO);
    machine.answer('launches.read', () => ({
        rev: 1,
        launches: [{ id: 'web', name: 'Web app', kind: 'service' as const, command: 'bun dev', url: 'http://localhost:5199', shared: false }],
        approved: ['web']
    }));
    workspace = await openFakeWorkspace(machine, { views: [VIEW] }, { activeViewId: 'main', views: {} });
    page = mount();
    await page.renderApp();
    await until(() => machine.requests('browser.open').length > 0 && machine.requests('launches.read').length > 0);
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
});

async function status(patch: Partial<BrowserInfo>): Promise<void> {
    await act(async () => machine.emit('browser.status', { ...INFO, ...patch }));
}

test('its errors are counted by the machine and read there once the list opens', async () => {
    machine.answer('browser.errors', () => ({
        pageErrors: { since: 1, errors: 1, warnings: 0, entries: [{ level: 'error' as const, text: 'Uncaught TypeError: bad', count: 1, at: 2 }] }
    }));
    await status({ pageErrors: { since: 1, errors: 0, warnings: 0 } });
    expect(buttonNamed('1 error on this page')).toBeNull();

    await status({ pageErrors: { since: 1, errors: 1, warnings: 0 } });
    expect(machine.requests('browser.errors')).toEqual([]);
    await clickOn(buttonNamed('1 error on this page'));
    await until(() => everything().includes('Uncaught TypeError: bad'));
    expect(machine.requests('browser.errors')).toEqual([{ browserId: 'page' }]);
});

test('without its server it names the launch, and goes to its address once when that runs', async () => {
    await status({ error: 'net::ERR_CONNECTION_REFUSED' });
    await until(() => everything().includes('Web app is not running'));

    await act(async () => machine.emit('launch.status', STARTING));
    await until(() => everything().includes('Web app is starting'));
    await act(async () => machine.emit('launch.status', { ...STARTING, state: 'running' }));

    expect(machine.requests('browser.navigate')).toEqual([{ browserId: 'page', url: URL_OF_PAGE }]);
    await until(() => !everything().includes('Web app is starting'));
});
