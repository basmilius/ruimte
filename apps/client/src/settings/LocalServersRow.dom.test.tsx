import { afterEach, describe, expect, test } from 'bun:test';
import type { EndpointInfo } from '@ruimte/contracts';
import { clickOn, until } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { machineInfo, openMachineRow } from '../../testing/machine-row';

const LABEL = 'Let your devices open sites on This machine';

let close: () => Promise<void>;
let machine: FakeMachine;
let open: boolean | undefined;

function infoOf(): EndpointInfo {
    return machineInfo({ features: ['endpoint.info', 'endpoint.setIdentity'], devicesOpenLocalServers: open });
}

function localServersSwitch(): HTMLElement | null {
    return document.querySelector(`[role="switch"][aria-label="${LABEL}"]`);
}

async function openRow(): Promise<void> {
    machine = new FakeMachine();
    machine.answer('endpoint.info', () => infoOf());
    machine.answer('endpoint.setIdentity', (payload) => {
        open = payload.devicesOpenLocalServers ?? open;

        return infoOf();
    });
    close = await openMachineRow(machine, infoOf(), 'machines.machine.localServers');
}

afterEach(() => close());

describe('Settings > Account > this machine > Let your devices open sites here', () => {
    test('is on by default, and a person turns it off and on again', async () => {
        open = true;
        await openRow();
        await until(() => localServersSwitch() !== null);

        expect(document.body.textContent).toContain('Your phone or another computer opens a site that runs on this machine, such as one you are building.');
        expect(localServersSwitch()!.getAttribute('aria-checked')).toBe('true');

        await clickOn(localServersSwitch());
        await until(() => localServersSwitch()!.getAttribute('aria-checked') === 'false');
        await clickOn(localServersSwitch());
        await until(() => localServersSwitch()!.getAttribute('aria-checked') === 'true');

        expect(machine.requests('endpoint.setIdentity').map((payload) => payload.devicesOpenLocalServers)).toEqual([false, true]);
    });

    test('is not drawn for a machine from before the switch', async () => {
        open = undefined;
        await openRow();
        await until(() => (document.body.textContent ?? '').includes('Browser and device streaming'));

        expect(localServersSwitch()).toBeNull();
    });
});
