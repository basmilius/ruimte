import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { deviceReferenceOf, REQUEST_SCHEMAS, type ProjectView, type RequestType } from '@ruimte/contracts';
import { mount, until, type Mounted } from '../../../testing/dom';
import { button } from '../../../testing/dom-helpers';
import { answerDevices, FAKE_EMULATOR, FAKE_PHONE, type FakeDevices } from '../../../testing/fake-devices';
import { FakeMachine } from '../../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../../testing/fake-workspace';

const PHONE: ProjectView = { kind: 'device', id: 'phone', name: FAKE_PHONE.name, device: deviceReferenceOf(FAKE_PHONE) };
const EMULATOR: ProjectView = { kind: 'device', id: 'pixel', name: FAKE_EMULATOR.name, device: deviceReferenceOf(FAKE_EMULATOR) };

let machine: FakeMachine;
let devices: FakeDevices;
let workspace: FakeWorkspace | null = null;
let page: Mounted | null = null;

function toolbarText(): string {
    return document.body.querySelector('header')?.textContent ?? document.body.textContent ?? '';
}

async function show(view: ProjectView): Promise<void> {
    workspace = await openFakeWorkspace(machine, { views: [view] }, { activeViewId: view.id, views: {} });
    page = mount();
    await page.renderApp();
    await until(() => button('Device tools') !== null);
}

beforeEach(() => {
    machine = new FakeMachine();
    devices = answerDevices(machine, [FAKE_PHONE, FAKE_EMULATOR]);
});

afterEach(async () => {
    await page?.unmount();
    workspace?.close();
    devices.restore();
    page = null;
    workspace = null;
});

describe("a phone's battery on its device view", () => {
    test('shows how full a phone is', async () => {
        devices.power = { level: 14, plugged: false, charging: false };
        await show(PHONE);
        await until(() => document.body.textContent?.includes('14%') === true);
        expect(machine.requests('device.power')[0]).toEqual({ backendId: 'android', platform: 'android', deviceId: 'R5CT' });
    });

    test('shows nothing for an emulator, and asks an older machine nothing', async () => {
        devices.power = { level: 50, plugged: false, charging: false };
        await show(EMULATOR);
        expect(machine.requests('device.power')).toHaveLength(0);
        expect(toolbarText()).not.toContain('%');
        await page!.unmount();
        workspace!.close();

        machine.answersOnly((Object.keys(REQUEST_SCHEMAS) as RequestType[]).filter((type) => type !== 'device.power'));
        await show(PHONE);
        expect(machine.requests('device.power')).toHaveLength(0);
        expect(toolbarText()).not.toContain('50%');
    });
});
