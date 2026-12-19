import { afterEach, expect, spyOn, test } from 'bun:test';
import type { BrowserControlChanged, BrowserControlState, ProjectView, RequestType } from '@ruimte/contracts';
import i18next from 'i18next';
import { act } from 'react';
import { controlDialog } from '@/browser/control-ui';
import * as holds from '@/browser/page-hold';
import { browserRegistry } from '@/clients/browser/registry';
import type { BrowserContextParams } from '@/desktop/bridge';
import dutch from '@/i18n/locales/nl/browser.json';
import { TransportError } from '@/transport-api/transport';
import { clickOn, mount, pressKey, until, type Mounted } from '../../testing/dom';
import { buttonWithText, everything, installDesktop, menuItem, removeDesktop } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const PROJECT = 'project-atlas';
const NODE = { projectId: PROJECT, kind: 'node', id: 'page' } as const;
const VIEW = { projectId: PROJECT, kind: 'view', id: 'standalone' } as const;
const ALLOWED: BrowserControlChanged = { version: 1, target: NODE, enabled: true, status: 'enabled', generation: 'allowed' };
const DOCUMENT: ProjectView[] = [
    {
        kind: 'canvas',
        id: 'main',
        name: 'Main',
        nodes: [{ id: 'page', kind: 'browser', title: 'Docs', x: 0, y: 0, w: 640, h: 420 }],
        texts: [],
        edges: [],
        layouts: []
    },
    { kind: 'browser', id: 'standalone', name: 'Closed browser', url: '' }
];
let workspace: FakeWorkspace | undefined;
let mounted: Mounted | undefined;
let cleanup: (() => void)[] = [];

afterEach(async () => {
    await mounted?.unmount();
    workspace?.close();
    controlDialog.close();
    for (const restore of cleanup) {
        restore();
    }
    cleanup = [];
    removeDesktop();
    await i18next.changeLanguage('en');
});

async function setup(machine: FakeMachine, targets: BrowserControlChanged[] = [], thisMachine = false): Promise<void> {
    machine.answer('browser.controlState', () => ({ version: 1, projectId: PROJECT, targets }) satisfies BrowserControlState);
    workspace = await openFakeWorkspace(machine, { views: DOCUMENT }, { activeViewId: 'main', views: {} }, {}, { thisMachine });
    mounted = mount();
    await mounted.renderApp();
    await until(() => document.querySelector('[data-node-id="page"]') !== null);
}

function checkbox(label = 'Allow agent control'): HTMLElement | null {
    return menuItem(label, 'menuitemcheckbox');
}

function contextMenu(target: Element): Promise<void> {
    return act(async () => {
        target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10, button: 2 }));
    });
}

test('canvas consent warns first, identifies the current page and shows confirmed occupancy and revocation', async () => {
    const machine = new FakeMachine();
    const page = spyOn(holds, 'getControlPage').mockReturnValue({ pageId: 'live-instance', route: 'local', stop() {} });
    cleanup.push(() => page.mockRestore());
    installDesktop();
    await setup(machine, [], true);
    const reply = Promise.withResolvers<{ version: 1; projectId: string; targets: BrowserControlChanged[] }>();
    machine.answer('browser.controlSet', () => reply.promise);
    await contextMenu(document.querySelector('[data-node-id="page"]')!);
    await until(() => checkbox()?.getAttribute('aria-checked') === 'false');
    const permission = checkbox()!;
    await act(async () => permission.focus());
    await pressKey(permission, 'Enter');
    await until(() => buttonWithText('Allow agent control') !== null);
    expect(everything()).toContain('submit forms');
    expect(everything()).toContain('other websites');
    expect(everything()).toContain('after a restart');
    expect(machine.requests('browser.controlSet')).toEqual([]);
    await clickOn(buttonWithText('Allow agent control'));
    expect(machine.requests('browser.controlSet')).toEqual([
        {
            version: 1,
            target: NODE,
            enabled: true,
            expectedGeneration: null,
            route: 'local',
            pageId: 'live-instance'
        }
    ]);
    expect(document.querySelector('button[aria-label="Stop agent control"]')).toBeNull();
    await act(async () => reply.resolve({ version: 1, projectId: PROJECT, targets: [ALLOWED] }));
    await until(() => document.querySelector('button[aria-label="Stop agent control"]') !== null);
    await act(async () => machine.emit('browser.controlChanged', { ...ALLOWED, status: 'in-use', agentName: 'Codex' }));
    expect(document.querySelector('button[aria-label="Agent control. In use by Codex"]')).not.toBeNull();
    await act(async () => machine.emit('browser.controlChanged', { ...ALLOWED, enabled: false, status: 'revoking' }));
    expect(document.querySelector('button[aria-label="Agent control. Stopping agent control…"]')).not.toBeNull();
});

test('the sidebar uses the view identity and stop all includes its closed browser', async () => {
    const machine = new FakeMachine();
    await setup(machine, [ALLOWED, { ...ALLOWED, target: VIEW, status: 'unavailable' }]);
    const sidebar = [...document.querySelectorAll('[data-sidebar-row]')].find((item) => item.textContent?.includes('Closed browser'));
    expect(sidebar).toBeDefined();
    await contextMenu(sidebar!);
    await until(() => checkbox()?.getAttribute('aria-checked') === 'true');
    expect(everything()).toContain('Permission saved');
    const overview = menuItem('Browser agent control')!;
    await act(async () => overview.focus());
    await pressKey(overview, 'Enter');
    await until(() => buttonWithText('Stop all and clear permissions') !== null);
    expect(document.querySelector('[aria-label="Stop agent control for Closed browser"]')).not.toBeNull();
    machine.answer('browser.controlSet', () => ({ version: 1, projectId: PROJECT, targets: [] }) satisfies BrowserControlState);
    await clickOn(buttonWithText('Stop all and clear permissions'));
    await until(() => everything().includes('No browser permissions are enabled.'));
    expect(machine.requests('browser.controlSet')).toEqual([{ version: 1, projectId: PROJECT, stopAll: true }]);
});

test('keyboard opens the browser toolbar menu and a legacy machine refuses the unchecked control', async () => {
    const machine = new FakeMachine();
    const features = machine.connection.features ?? [];
    machine.answersOnly(features.filter((type) => type !== 'browser.controlSet' && type !== 'browser.controlState') as RequestType[]);
    await setup(machine);
    const toolbar = document.querySelector('button[aria-label^="Agent control. This machine"]');
    expect(toolbar).not.toBeNull();
    await pressKey(toolbar!, 'ArrowDown');
    await until(() => checkbox() !== null);
    expect(checkbox()?.getAttribute('aria-disabled')).toBe('true');
    expect(checkbox()?.getAttribute('aria-checked')).toBe('false');
    expect(machine.requests('browser.controlState')).toEqual([]);
    expect(machine.requests('browser.controlSet')).toEqual([]);
});

test('a desktop guest menu shows the other holder in Dutch and allows keyboard revocation', async () => {
    i18next.addResourceBundle('nl', 'browser', dutch, true, true);
    await i18next.changeLanguage('nl');
    let guestMenu: ((params: BrowserContextParams) => void) | undefined;
    installDesktop({
        onBrowserContextMenu: (listener) => {
            guestMenu = listener;
            return () => {
                guestMenu = undefined;
            };
        }
    });
    const registryKey = spyOn(browserRegistry, 'keyOfContents').mockReturnValue('fake-machine:page');
    const guest = spyOn(browserRegistry, 'get').mockReturnValue(document.createElement('webview') as NonNullable<ReturnType<typeof browserRegistry.get>>);
    cleanup.push(
        () => registryKey.mockRestore(),
        () => guest.mockRestore()
    );
    const machine = new FakeMachine();
    await setup(machine, [ALLOWED]);
    await act(async () =>
        guestMenu?.({
            webContentsId: 7,
            guest: 'browser',
            x: 4,
            y: 4,
            pageURL: 'https://example.test',
            linkURL: '',
            linkText: '',
            srcURL: '',
            mediaType: 'none',
            isEditable: false,
            selectionText: '',
            editFlags: { canCut: false, canCopy: false, canPaste: false, canSelectAll: false }
        })
    );
    await until(() => checkbox('Agentbediening toestaan') !== null);
    expect(checkbox('Agentbediening toestaan')?.getAttribute('aria-checked')).toBe('true');
    expect(everything()).toContain('Pagina in beheer bij een ander venster');
    expect(machine.requests('browser.controlSet')).toEqual([]);
    machine.answer('browser.controlSet', () => ({ version: 1, projectId: PROJECT, targets: [] }) satisfies BrowserControlState);
    const permission = checkbox('Agentbediening toestaan')!;
    await act(async () => permission.focus());
    await pressKey(permission, 'Enter');
    expect(machine.requests('browser.controlSet')).toEqual([{ version: 1, target: NODE, enabled: false, expectedGeneration: 'allowed' }]);
});

test('the direct stop reports an unconfirmed revocation and restores the latest machine status', async () => {
    const machine = new FakeMachine();
    const localStop = spyOn(browserRegistry, 'stop').mockImplementation(() => undefined);
    const page = spyOn(holds, 'getControlPage').mockReturnValue({ pageId: 'live-instance', route: 'local', stop: () => browserRegistry.stop('local:page') });
    cleanup.push(
        () => localStop.mockRestore(),
        () => page.mockRestore()
    );
    installDesktop();
    await setup(machine, [ALLOWED], true);
    machine.answer('browser.controlSet', () => {
        expect(localStop).toHaveBeenCalledWith('local:page');
        throw new TransportError('storage-failed', 'Cannot persist');
    });
    const direct = () => document.querySelector('button[aria-label="Stop agent control"]');
    await until(() => direct() !== null);
    await clickOn(direct());
    await until(() => everything().includes('Could not confirm that agent control stopped'));
    await until(() => direct() !== null);
    expect(machine.requests('browser.controlSet')).toEqual([{ version: 1, enabled: false, target: NODE, expectedGeneration: 'allowed' }]);
    expect(machine.requests('browser.controlState')).toHaveLength(2);
});

test('direct stop returns keyboard focus to the remaining browser control button', async () => {
    const machine = new FakeMachine();
    await setup(machine, [ALLOWED]);
    machine.answer('browser.controlSet', () => ({ version: 1, projectId: PROJECT, targets: [] }) satisfies BrowserControlState);
    const stop = 'button[aria-label="Stop agent control"]';
    await until(() => document.querySelector(stop) !== null);
    const button = document.querySelector<HTMLButtonElement>(stop)!;
    await act(async () => button.focus());
    await clickOn(button);
    await until(() => document.querySelector(stop) === null);
    expect(document.activeElement?.getAttribute('aria-label')).toContain('Agent control is unavailable for pages streamed from the machine.');
});

test.each([
    ['en', 'Allow agent control', 'Agent control is unavailable for pages streamed from the machine.'],
    ['nl', 'Agentbediening toestaan', 'Agentbediening is niet beschikbaar voor pagina’s die vanaf de machine worden gestreamd.']
])('the machine stream explains the disabled switch in %s without sending consent', async (language, allow, status) => {
    i18next.addResourceBundle('nl', 'browser', dutch, true, true);
    await i18next.changeLanguage(language);
    const machine = new FakeMachine();
    await setup(machine);
    await contextMenu(document.querySelector('[data-node-id="page"]')!);
    await until(() => everything().includes(status) && checkbox(allow) !== null);
    const permission = checkbox(allow)!;
    expect(permission.getAttribute('aria-checked')).toBe('false');
    expect(permission.getAttribute('aria-disabled')).toBe('true');
    await pressKey(permission, 'Enter');
    expect(machine.requests('browser.controlSet')).toEqual([]);
});

test('an open menu reacts to the verified page arriving and leaving without changing the saved choice', async () => {
    const machine = new FakeMachine();
    const page = spyOn(holds, 'getControlPage').mockReturnValue(undefined);
    const listeners = new Set<() => void>();
    const subscriptions = spyOn(holds, 'subscribeControlPages').mockImplementation((listener) => {
        listeners.add(listener);
        return () => {
            listeners.delete(listener);
        };
    });
    cleanup.push(
        () => page.mockRestore(),
        () => subscriptions.mockRestore()
    );
    installDesktop();
    await setup(machine, [], true);
    await contextMenu(document.querySelector('[data-node-id="page"]')!);
    await until(() => everything().includes('Agent control off') && checkbox()?.getAttribute('aria-disabled') === 'true');
    expect(listeners.size).toBeGreaterThan(0);
    await act(async () => {
        page.mockReturnValue({ pageId: 'live-instance', route: 'local', stop() {} });
        for (const listener of listeners) {
            listener();
        }
    });
    await until(() => checkbox()?.getAttribute('aria-disabled') !== 'true');
    expect(checkbox()?.getAttribute('aria-checked')).toBe('false');
    await act(async () => {
        page.mockReturnValue(undefined);
        for (const listener of listeners) {
            listener();
        }
    });
    expect(checkbox()?.getAttribute('aria-disabled')).toBe('true');
    expect(machine.requests('browser.controlSet')).toEqual([]);
});
