import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { deviceReferenceOf, type ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { useDevices } from '@/clients/devices/state';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, dialogTitled, menuItem } from '../../testing/dom-helpers';
import { answerDevices, FAKE_SIMULATOR, type FakeDevices } from '../../testing/fake-devices';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const PHONE: ProjectView = { kind: 'device', id: 'phone', name: FAKE_SIMULATOR.name, device: deviceReferenceOf(FAKE_SIMULATOR) };
const TARGET = { backendId: 'simctl', platform: 'ios', deviceId: FAKE_SIMULATOR.deviceId };

let machine: FakeMachine;
let devices: FakeDevices;
let workspace: FakeWorkspace;
let page: Mounted;

function eraseDialog(): HTMLElement | null {
    return dialogTitled('Erase iPhone 18 Pro?');
}

function lifecycle(): string[] {
    return machine.sent
        .filter((request) => request.type === 'device.shutdown' || request.type === 'device.boot' || request.type === 'device.action')
        .map((request) => (request.type === 'device.action' ? (request.payload as { action: string }).action : request.type));
}

async function openMore(): Promise<void> {
    await until(() => document.querySelector('button[aria-label="More device actions"]') !== null);
    await clickOn(document.querySelector('button[aria-label="More device actions"]'));
}

beforeEach(async () => {
    machine = new FakeMachine();
    devices = answerDevices(machine);
    workspace = await openFakeWorkspace(machine, { views: [PHONE] }, { activeViewId: PHONE.id, views: {} });
    page = mount();
    await page.renderApp();
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
    devices.restore();
});

describe('restarting and erasing a device', () => {
    test('restarts a device by shutting it down and starting it again', async () => {
        await openMore();
        await until(() => menuItem('Restart') !== null);
        await clickOn(menuItem('Restart'));
        await until(() => lifecycle().length === 2);

        expect(lifecycle()).toEqual(['device.shutdown', 'device.boot']);
    });

    test('asks before it erases, then shuts the device down, erases it and starts it again', async () => {
        await openMore();
        await until(() => menuItem('Erase…') !== null);
        await clickOn(menuItem('Erase…'));
        await until(() => eraseDialog() !== null);

        expect(eraseDialog()!.textContent).toContain('Deletes every app, its data and the settings on iPhone 18 Pro');
        expect(lifecycle()).toEqual([]);

        await clickOn(buttonWithText('Erase', eraseDialog()!));
        await until(() => lifecycle().length === 3);

        expect(lifecycle()).toEqual(['device.shutdown', 'erase', 'device.boot']);
        expect(machine.requests('device.action')).toEqual([{ ...TARGET, action: 'erase' }] as never);
        await until(() => eraseDialog() === null);
    });

    test('says why nothing is erased when this client no longer knows the machine', async () => {
        await act(async () => useDevices.getState().askErase({ endpointId: 'gone', device: FAKE_SIMULATOR }));
        await until(() => eraseDialog() !== null);

        await clickOn(buttonWithText('Erase', eraseDialog()!));
        await until(() => eraseDialog()?.textContent?.includes('This machine is not known here') === true);

        expect(lifecycle()).toEqual([]);
        await act(async () => useDevices.getState().askErase(null));
    });
});
