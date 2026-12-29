import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { projectSwitch } from '@/project/open';
import type { SwitchTarget } from '@/project/project-switch';
import { DormantScreen, ProjectSwitchScreen } from '@/project/ProjectSwitchScreen';
import { usePulsarAccount } from '@/pulsar/account';
import { announceArrival, watchArrival } from '@/splash/arrival';
import { useWindow } from '@/workspace/window';
import { mount, until, type Mounted } from '../../testing/dom';
import { installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace } from '../../testing/fake-workspace';
import { machineBridge } from '../../testing/machine-bridge';
import { emptyCanvas } from '../../testing/project-fixtures';

let page: Mounted;
let shown: string[];

const TARGET: SwitchTarget = { endpointId: 'studio', folder: '/Users/robin/acme', summary: null };

beforeEach(() => {
    localStorage.clear();
    shown = [];
    watchArrival(window, () => shown.push(document.body.textContent ?? ''));
    page = mount();
});

afterEach(async () => {
    // Takes the listeners of a test the app never arrived in.
    announceArrival();
    await page.unmount();
    removeDesktop();

    usePulsarAccount.setState({ status: 'loading' });
    projectSwitch.store.setState({ kind: 'idle' }, true);
    useWindow.setState({ booting: true, dormant: null });
});

describe('the app makes the splash screen go', () => {
    test('once the project of the window is drawn', async () => {
        const workspace = await openFakeWorkspace(new FakeMachine(), { views: [emptyCanvas()] }, { activeViewId: 'main', views: {} });

        await page.renderApp();
        await until(() => shown.length > 0);
        expect(document.querySelector('[data-splash-landing] svg')).not.toBeNull();
        workspace.close();
    });

    test('on a first run that asks where agents run', async () => {
        installDesktop({ machine: machineBridge('ask') });
        useWindow.getState().setBooting(false);

        await page.renderApp();
        await until(() => shown.length > 0);
        expect(shown[0]).toContain('Welcome to Ruimte');
    });

    test('on Home as soon as it is drawn, while the account still loads', async () => {
        installDesktop({ machine: machineBridge('none') });
        useWindow.getState().setBooting(false);
        usePulsarAccount.setState({ status: 'loading' });

        await page.renderApp();
        await until(() => shown.length > 0);
        expect(document.querySelector('[data-splash-landing] svg')).not.toBeNull();
        expect(shown[0]).toContain('Looking up your machines');
    });

    test('on the card of a project that waits for its machine, once that shows', async () => {
        projectSwitch.store.setState({ kind: 'connecting', target: TARGET, visible: false });
        await page.render(<ProjectSwitchScreen />);
        expect(shown).toEqual([]);

        await act(async () => projectSwitch.store.setState({ kind: 'connecting', target: TARGET, visible: true }));
        expect(shown).toHaveLength(1);
        expect(shown[0]).toContain('Cancel');
    });

    test('on a window of the last session that waits for the focus', async () => {
        useWindow.getState().setDormant({ endpointId: 'studio', projectId: 'acme' });
        await page.render(<DormantScreen />);
        expect(shown).toHaveLength(1);
    });
});

describe('a client that fails while it loads', () => {
    let root: HTMLElement;

    beforeEach(() => {
        root = document.createElement('div');
        root.id = 'root';
        document.body.append(root);
    });

    afterEach(() => root.remove());

    test('makes it go when it throws before it drew anything', () => {
        window.dispatchEvent(new ErrorEvent('error', { message: 'boom' }));
        expect(shown).toHaveLength(1);
    });

    test('makes it go when a script of it does not load', () => {
        const script = document.createElement('script');

        root.append(document.createElement('p'));
        document.body.append(script);
        script.dispatchEvent(new Event('error'));
        expect(shown).toEqual([]);

        root.replaceChildren();
        script.dispatchEvent(new Event('error'));
        expect(shown).toHaveLength(1);
        script.remove();
    });

    test('leaves it be for a picture that does not load', () => {
        const picture = document.createElement('img');

        document.body.append(picture);
        picture.dispatchEvent(new Event('error'));
        expect(shown).toEqual([]);
        picture.remove();
    });
});
