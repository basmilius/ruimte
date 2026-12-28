import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { provideCaptureServices } from '@/capture/ports';
import { ViewsPane } from '@/settings/panes/ViewsPane';
import { useSettings } from '@/state/settings';
import { clickOn, mount, until, type Mounted } from '../../../testing/dom';
import { buttonWithText, everything, installDesktop, removeDesktop, tabNamed } from '../../../testing/dom-helpers';
import { fakeCapture, fakeCaptureShell } from '../../../testing/fake-capture';
import { connectFakeMachine, FakeMachine } from '../../../testing/fake-machine';

let page: Mounted;
let disconnect: () => void;

beforeEach(async () => {
    // The Canvas tab holds the link to the machine picked in it.
    disconnect = connectFakeMachine(new FakeMachine());
    await act(async () => useSettings.getState().update({ canvasRenderDistance: 'standard', sidebarNodeSort: 'canvas', sidebarNodeSortThen: 'recent' }));
});

afterEach(async () => {
    await page.unmount();
    disconnect();
    await act(async () => useSettings.getState().update({ canvasRenderDistance: 'standard', sidebarNodeSort: 'canvas', sidebarNodeSortThen: 'recent' }));
});

describe('Settings > Views > Canvas > Order in the sidebar', () => {
    const row = (label: string) =>
        [...document.querySelectorAll<HTMLElement>('*')].some((element) => element.childElementCount === 0 && element.textContent === label);

    test('sits under Canvas and asks for the order within a kind or status only when there is one', async () => {
        page = mount();
        await page.render(<ViewsPane />);
        await until(() => row('Order in the sidebar'));
        expect(row('Within a kind or status')).toBe(false);

        await act(async () => useSettings.getState().update({ sidebarNodeSort: 'status' }));
        await until(() => row('Within a kind or status'));
        await act(async () => useSettings.getState().update({ sidebarNodeSort: 'name' }));
        await until(() => !row('Within a kind or status'));
    });
});

describe('Settings > Views > Capture', () => {
    afterEach(async () => {
        provideCaptureServices(null);
        removeDesktop();
        await act(async () => useSettings.getState().update({ captureFps: 60, captureOpensOn: 'last' }));
    });

    test('is there in every desktop app that can capture, Linux too, and the frame rate it picks is the next recording’s', async () => {
        installDesktop(fakeCaptureShell('linux').bridge);
        provideCaptureServices(fakeCapture().services);
        page = mount();
        await page.render(<ViewsPane />);
        await until(() => tabNamed('Capture') !== null);
        // Linux has no swipe, so no Browser tab, but capture stands on its own.
        expect(tabNamed('Browser')).toBeNull();

        await clickOn(tabNamed('Capture'));
        await until(() => everything().includes('Frames per second'));
        expect(everything()).toContain('Screen pixels');
        expect(everything()).toContain('Copy when done');

        await clickOn([...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((option) => option.textContent === '30') ?? null);
        expect(useSettings.getState().captureFps).toBe(30);
    });

    test('opens the picker on what a person sets, and saves in the folder they choose until they reset it', async () => {
        installDesktop(fakeCaptureShell().bridge);
        provideCaptureServices(fakeCapture().services);
        page = mount();
        await page.render(<ViewsPane />);
        await until(() => tabNamed('Capture') !== null);
        await clickOn(tabNamed('Capture'));
        await until(() => everything().includes('/Users/person/Downloads'));
        expect(buttonWithText('Reset')).toBeNull();

        await clickOn(buttonWithText('Choose…'));
        await until(() => everything().includes('/Users/person/Clips'));
        await clickOn(buttonWithText('Reset'));
        await until(() => everything().includes('/Users/person/Downloads'));

        await clickOn([...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((option) => option.textContent === 'Screenshot') ?? null);
        expect(useSettings.getState().captureOpensOn).toBe('screenshot');
    });

    test('a shell that only takes screenshots of pages keeps the copy switch and leaves out the rows of a recording', async () => {
        installDesktop({ platform: 'darwin', capturePage: async () => new Uint8Array([1]) });
        provideCaptureServices(fakeCapture().services);
        page = mount();
        await page.render(<ViewsPane />);
        await until(() => tabNamed('Capture') !== null);
        await clickOn(tabNamed('Capture'));
        await until(() => everything().includes('Copy when done'));
        expect(everything()).not.toContain('Frames per second');
    });

    test('a browser tab has no Capture tab', async () => {
        provideCaptureServices(fakeCapture().services);
        page = mount();
        await page.render(<ViewsPane />);
        await until(() => tabNamed('Canvas') !== null);
        expect(tabNamed('Capture')).toBeNull();
    });
});
