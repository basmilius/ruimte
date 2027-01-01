import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { EndpointInfo } from '@ruimte/contracts';
import { act } from 'react';
import { endpointById, LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { adoptEndpointInfo } from '@/workspace/server-info';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { typeInto } from '../../testing/dom-helpers';
import { connectFakeMachine, FakeMachine } from '../../testing/fake-machine';
import { BrokerRow } from './MachineSettings';

let machine: FakeMachine;
let disconnect: () => void;
let page: Mounted;

function infoOf(patch: Partial<EndpointInfo> = {}): EndpointInfo {
    return {
        id: 'machine-1',
        label: 'Studio',
        platform: 'darwin',
        version: '1.0.0',
        reachability: 'loopback',
        authenticated: false,
        broker: { mode: 'default' },
        lanDoor: true,
        ...patch
    };
}

function mode(label: string): HTMLElement {
    return [...page.host.querySelectorAll<HTMLElement>('[role="radio"]')].find((radio) => radio.textContent === label)!;
}

beforeEach(async () => {
    machine = new FakeMachine();
    disconnect = connectFakeMachine(machine);
    page = mount();
    await act(async () => adoptEndpointInfo(LOCAL_ENDPOINT_ID, infoOf()));
    await page.render(<BrokerRow endpoint={endpointById(LOCAL_ENDPOINT_ID)!} reason={null} />);
});

afterEach(async () => {
    await page.unmount();
    disconnect();
});

describe('the connection service of a machine', () => {
    test('keeps a URL that is being typed while another setting of the machine changes', async () => {
        await clickOn(mode('Custom'));
        await typeInto(page.host.querySelector('input')!, 'wss://mine');

        await act(async () => adoptEndpointInfo(LOCAL_ENDPOINT_ID, infoOf({ lanDoor: false })));
        expect(page.host.querySelector('input')?.value).toBe('wss://mine');

        await act(async () => adoptEndpointInfo(LOCAL_ENDPOINT_ID, infoOf({ broker: { mode: 'off' } })));
        expect(page.host.querySelector('input')).toBeNull();
        expect(mode('Off').getAttribute('aria-checked')).toBe('true');
    });

    test('goes back to the saved choice when the machine refuses another', async () => {
        machine.answer('endpoint.setIdentity', () => {
            throw new Error('Refused');
        });
        await clickOn(mode('Off'));
        await until(() => machine.requests('endpoint.setIdentity').length === 1);

        await until(() => mode('Default').getAttribute('aria-checked') === 'true');
        expect(mode('Off').getAttribute('aria-checked')).toBe('false');
    });
});
