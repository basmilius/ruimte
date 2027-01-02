import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { LaunchStatus, ProjectCanvasView } from '@ruimte/contracts';
import { act } from 'react';
import { useChatChooser } from '@/chat-offer/chat-chooser';
import { browserRegistry, useBrowser } from '@/clients/browser/registry';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { useToasts } from '@/state/toasts';
import { useUi } from '@/state/ui';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonNamed, everything, installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const ADDRESS = 'http://localhost:5199/orders';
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
const RUNNING: LaunchStatus = { ...STARTING, state: 'running' };

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let approved: string[];
let reloads: number;

function canvas(url?: string): ProjectCanvasView {
    return {
        kind: 'canvas',
        id: 'main',
        name: 'Main',
        nodes: [{ id: 'page', kind: 'browser', title: 'Shop', x: 0, y: 0, w: 640, h: 420, ...(url === undefined ? {} : { url }) }],
        texts: [],
        edges: [],
        layouts: []
    };
}

async function open(url?: string): Promise<void> {
    workspace = await openFakeWorkspace(machine, { views: [canvas(url)] }, { activeViewId: 'main', views: {} }, {}, { thisMachine: true });
    page = mount();
    await page.renderApp();
    await until(() => machine.requests('launches.read').length > 0);
}

function pageKey(): string {
    return endpointKey(useProject.getState().currentEndpointId!, 'page');
}

/* The page came back without a server, the way Chromium says it. */
async function refuse(url = ADDRESS): Promise<void> {
    await until(() => browserRegistry.has(pageKey()));
    Object.assign(browserRegistry.get(pageKey())!, { getWebContentsId: () => 7, reloadIgnoringCache: () => void (reloads += 1) });
    await act(async () => useBrowser.getState().patch(pageKey(), { url, loading: false, error: { url, code: -102, description: 'ERR_CONNECTION_REFUSED' } }));
}

async function report(status: LaunchStatus): Promise<void> {
    await act(async () => machine.emit('launch.status', status));
}

beforeEach(() => {
    localStorage.clear();
    approved = ['web'];
    reloads = 0;
    installDesktop();
    machine = new FakeMachine();
    machine.answer('browser.devServers', () => ({ servers: [{ port: 5173, title: 'Docs' }] }));
    machine.answer('launch.start', () => ({ outcome: 'started' as const }));
    machine.answer('launches.read', () => ({
        rev: 1,
        launches: [
            { id: 'worker', name: 'Worker', kind: 'service' as const, command: 'bun worker', shared: false },
            { id: 'web', name: 'Web app', kind: 'service' as const, command: 'bun dev', url: 'http://localhost:5199', shared: false },
            { id: 'docs', name: 'Docs site', kind: 'service' as const, command: 'bun docs', url: 'http://localhost:5173', shared: false }
        ],
        approved
    }));
});

afterEach(async () => {
    await act(async () => {
        browserRegistry.destroy(pageKey());
        useChatChooser.getState().close();
        useToasts.setState({ toasts: [] });
        useUi.getState().setPanel({ open: false, kind: 'launches' });
    });
    await page.unmount();
    workspace.close();
    removeDesktop();
});

test('an empty browser starts with the launches that serve a page, and a start opens their page', async () => {
    approved = ['web', 'docs'];
    await open();
    await until(() => everything().includes('Web app'));

    expect(everything()).toContain('localhost:5199, idle');
    expect(everything()).not.toContain('Worker');
    // The port of a launch is not offered a second time.
    expect(everything().match(/localhost:5173/g)).toHaveLength(1);

    await clickOn(buttonNamed('Launch Web app'));
    await until(() => browserRegistry.has(pageKey()));

    expect(machine.requests('launch.start')).toMatchObject([{ launchId: 'web' }]);
    expect(useBrowser.getState().byKey[pageKey()]?.url).toBe('http://localhost:5199');
});

test('a launch nobody approved asks first, and its page does not open', async () => {
    approved = [];
    machine.answer('launch.start', () => ({ outcome: 'held' as const, held: [{ launchId: 'web', command: 'bun dev', cwd: '/work' }], requestId: 'card-1' }));
    await open();
    await until(() => everything().includes('localhost:5199, needs approval'));
    await clickOn(buttonNamed('Review…'));
    await until(() => machine.requests('launch.start').length === 1);
    await act(async () => undefined);

    expect(machine.requests('launch.start')[0]?.approve).toBeUndefined();
    expect(browserRegistry.has(pageKey())).toBe(false);
});

test('a page without its server names the launch, starts it, and loads once when it runs', async () => {
    await open(ADDRESS);
    await refuse();
    await until(() => everything().includes('Web app is not running'));
    await clickOn(buttonNamed('Launch Web app'));
    expect(machine.requests('launch.start')).toMatchObject([{ launchId: 'web' }]);

    await report(STARTING);
    await until(() => everything().includes('Web app is starting'));
    expect(reloads).toBe(0);

    await report(RUNNING);
    expect(reloads).toBe(1);

    // It runs and still does not answer there, so the page says what it always said.
    await refuse();
    await report(RUNNING);
    expect(reloads).toBe(1);
    expect(everything()).toContain('The server refused the connection');
    expect(buttonNamed('Show output')).not.toBeNull();
});

test('a launch that failed says so with its exit code, and one at another address changes nothing', async () => {
    await open(ADDRESS);
    await refuse();
    await report({ ...STARTING, state: 'exited', exitCode: 1, endedAt: 253_000 });
    await until(() => everything().includes('Exit code 1 after'));
    expect(buttonNamed('Restart')).not.toBeNull();

    await refuse('http://localhost:4000/');
    await report(RUNNING);
    expect(reloads).toBe(0);
    expect(everything()).toContain('The server refused the connection');
    expect(buttonNamed('Show output')).toBeNull();
});

test('a page of a worktree loads again once the launch runs there', async () => {
    await open('http://localhost:4310');
    await refuse('http://localhost:4310');
    await act(async () => machine.emit('launch.worktreeStatus', { ...RUNNING, url: 'http://localhost:4310', port: 4310, worktree: '/worktrees/checkout' }));

    expect(reloads).toBe(1);
});
