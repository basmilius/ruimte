import { afterEach, describe, expect, test } from 'bun:test';
import type { BackgroundServiceState, DesktopBridge, MachineMode } from '@/desktop/bridge';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, everything, installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { machineBridge } from '../../testing/machine-bridge';
import { BackgroundServiceSection } from './BackgroundServiceSection';

const STATE: BackgroundServiceState = { support: 'supported', keepRunning: true, owner: 'service', failure: null, linger: null };

let page: Mounted;

async function open(machine: DesktopBridge['machine'] | MachineMode, state = STATE, lingered = state): Promise<void> {
    installDesktop({
        machine: typeof machine === 'string' ? machineBridge(machine) : machine,
        backgroundService: {
            state: async () => state,
            onState: () => () => undefined,
            setKeepRunning: async () => state,
            enableLinger: async () => lingered,
            stopMachine: () => undefined
        }
    });
    page = mount();
    await page.render(<BackgroundServiceSection />);
    // The section draws once the shell answered with its state.
    await until(() => everything().includes('keep working in the background'));
}

function dialog(): Element | null {
    return document.querySelector('[role="dialog"], [role="alertdialog"]');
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

test('keeping services after a logout succeeds while the background service itself failed', async () => {
    const failed: BackgroundServiceState = { ...STATE, owner: 'app', failure: 'Bootstrap failed: 5', linger: false };

    await open('local', failed, { ...failed, linger: true });
    await clickOn(buttonWithText('Allow'));
    await until(() => dialog() !== null);
    await clickOn(buttonWithText('Allow', dialog()!));
    await until(() => dialog() === null);

    expect(everything()).toContain('Bootstrap failed: 5');
});
