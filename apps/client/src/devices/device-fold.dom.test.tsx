import { afterEach, describe, expect, test } from 'bun:test';
import { deviceReferenceOf, type DeviceInfo, type ProjectView } from '@ruimte/contracts';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { menuItem, menuLabels } from '../../testing/dom-helpers';
import { answerDevices, FAKE_EMULATOR, FAKE_SIMULATOR, type FakeDevices } from '../../testing/fake-devices';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

let machine: FakeMachine;
let devices: FakeDevices;
let workspace: FakeWorkspace;
let page: Mounted;

function foldable(device: DeviceInfo): DeviceInfo {
    return { ...device, capabilities: { ...device.capabilities, tools: [...(device.capabilities.tools ?? []), 'fold'] } };
}

async function openFoldMenu(device: DeviceInfo): Promise<void> {
    machine = new FakeMachine();
    devices = answerDevices(machine, [device]);
    const view: ProjectView = { kind: 'device', id: 'phone', name: device.name, device: deviceReferenceOf(device) };
    workspace = await openFakeWorkspace(machine, { views: [view] }, { activeViewId: view.id, views: {} });
    page = mount();
    await page.renderApp();
    await until(() => document.querySelector('button[aria-label="Fold"]') !== null);
    await clickOn(document.querySelector('button[aria-label="Fold"]'));
    await until(() => menuLabels().includes('Closed'));
}

afterEach(async () => {
    await page.unmount();
    workspace.close();
    devices.restore();
});

describe('folding a device', () => {
    test('offers the five poses of an iPhone Duo and folds it to the one picked', async () => {
        await openFoldMenu(foldable(FAKE_SIMULATOR));

        expect(menuLabels()).toEqual(['Closed', 'Tent', 'Tabletop', 'Book', 'Open']);
        await clickOn(menuItem('Tabletop'));
        await until(() => machine.requests('device.action').length === 1);

        expect(machine.requests('device.action')[0]).toMatchObject({ action: 'setFold', value: 'tabletop' });
    });

    test('offers an Android emulator closed and open only', async () => {
        await openFoldMenu(foldable(FAKE_EMULATOR));

        expect(menuLabels()).toEqual(['Closed', 'Open']);
    });
});
