import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { APP_ARRIVED } from '@/splash/arrival';
import { useWindow } from '@/workspace/window';
import { mount, until, type Mounted } from '../../testing/dom';
import { installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace } from '../../testing/fake-workspace';
import { machineBridge } from '../../testing/machine-bridge';
import { emptyCanvas } from '../../testing/project-fixtures';

let page: Mounted;
let shown: string[];

function noteArrival(): void {
    shown.push(document.body.textContent ?? '');
}

beforeEach(() => {
    localStorage.clear();
    shown = [];
    addEventListener(APP_ARRIVED, noteArrival);
    page = mount();
});

afterEach(async () => {
    removeEventListener(APP_ARRIVED, noteArrival);
    await page.unmount();
    removeDesktop();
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

    test('on Home of a window without a project', async () => {
        useWindow.getState().setBooting(false);

        await page.renderApp();
        await until(() => shown.length > 0);
        expect(document.querySelector('[data-splash-landing] svg')).not.toBeNull();
    });
});
