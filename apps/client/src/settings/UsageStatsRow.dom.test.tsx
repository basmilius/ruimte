import { afterEach, describe, expect, test } from 'bun:test';
import { clickOn, until } from '../../testing/dom';
import { buttonWithText, everything } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { machineInfo, openMachineRow } from '../../testing/machine-row';

let close: () => Promise<void>;
let machine: FakeMachine;
let opened: string[];

function usageSwitch(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[aria-label="Send usage statistics from This machine"]');
}

async function open(usageStats: boolean | undefined): Promise<void> {
    opened = [];
    machine = new FakeMachine();
    machine.answer('endpoint.setIdentity', (payload) => machineInfo({ usageStats: payload.usageStats ?? usageStats }));
    close = await openMachineRow(machine, machineInfo({ usageStats }), 'machines.machine.usageStats', {
        openExternal: async (url) => {
            opened.push(url);
        }
    });
}

afterEach(() => close());

describe('Settings > Account > this machine > Share anonymous statistics', () => {
    test('is on, links to the privacy page, and turning it off tells the machine', async () => {
        await open(true);
        await until(() => usageSwitch() !== null);
        expect(usageSwitch()?.getAttribute('aria-checked')).toBe('true');

        await clickOn(buttonWithText('What is sent'));
        expect(opened).toEqual(['https://ruimte.app/privacy']);

        await clickOn(usageSwitch());
        await until(() => machine.requests('endpoint.setIdentity').length > 0);
        expect(machine.requests('endpoint.setIdentity')[0]).toMatchObject({ usageStats: false });
    });

    test('is not offered by a machine from before the switch', async () => {
        await open(undefined);
        await until(() => everything().includes('Name and icon'));
        expect(usageSwitch()).toBeNull();
    });
});
