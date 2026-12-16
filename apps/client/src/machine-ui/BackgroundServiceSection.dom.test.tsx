import { afterEach, describe, expect, test } from 'bun:test';
import type { BackgroundServiceState, DesktopBridge, MachineMode } from '@/desktop/bridge';
import { mount, until, type Mounted } from '../../testing/dom';
import { everything, installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { machineBridge } from '../../testing/machine-bridge';
import { BackgroundServiceSection } from './BackgroundServiceSection';

const STATE: BackgroundServiceState = { support: 'supported', keepRunning: true, owner: 'service', failure: null, linger: null };

let page: Mounted;

async function open(machine: DesktopBridge['machine'] | MachineMode): Promise<void> {
    installDesktop({
        machine: typeof machine === 'string' ? machineBridge(machine) : machine,
        backgroundService: {
            state: async () => STATE,
            onState: () => () => undefined,
            setKeepRunning: async () => STATE,
            enableLinger: async () => STATE,
            stopMachine: () => undefined
        }
    });
    page = mount();
    await page.render(<BackgroundServiceSection />);
    // The section draws once the shell answered with its state.
    await until(() => everything().includes('Stop the machine'));
}

afterEach(async () => {
    await page.unmount();
    removeDesktop();
});

describe('the way back to an app that only connects', () => {
    test.each([
        ['is offered where the shell can switch and this app runs a machine', 'local' as const, true],
        ['is not offered by a shell that cannot switch', undefined, false],
        ['is not offered where this app runs no machine', 'none' as const, false]
    ])('%s', async (_case, machine, offered) => {
        await open(machine);
        expect(everything().includes('Stop using this computer as a machine')).toBe(offered);
    });
});
