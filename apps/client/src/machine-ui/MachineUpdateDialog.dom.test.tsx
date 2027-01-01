import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { BackgroundServiceBridge, BackgroundServiceState } from '@/desktop/bridge';
import { useToasts } from '@/state/toasts';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { MachineUpdateDialog } from './MachineUpdateDialog';

const PENDING: BackgroundServiceState = {
    support: 'supported',
    keepRunning: true,
    owner: 'service',
    failure: null,
    linger: null,
    pendingRestart: { work: 1, answered: false }
};

let page: Mounted;
let restartNow: NonNullable<BackgroundServiceBridge['restartNow']>;

beforeEach(async () => {
    installDesktop({
        backgroundService: {
            state: async () => PENDING,
            onState: () => () => undefined,
            setKeepRunning: async () => PENDING,
            enableLinger: async () => PENDING,
            restartNow: () => restartNow(),
            restartWhenIdle: async () => PENDING,
            stopMachine: () => undefined
        }
    });
    page = mount();
    await page.render(<MachineUpdateDialog />);
    await until(() => buttonWithText('Restart now') !== null);
});

afterEach(async () => {
    await page.unmount();
    removeDesktop();
    useToasts.setState({ toasts: [] });
});

describe('Restart now after an update', () => {
    test.each([
        ['came back with a failure', async () => ({ ...PENDING, pendingRestart: null, failure: 'The service exited with 1' })],
        ['was refused', () => Promise.reject(new Error('The service exited with 1'))]
    ])('says why when the restart %s', async (_case, restart) => {
        restartNow = restart;
        await clickOn(buttonWithText('Restart now'));
        await until(() => useToasts.getState().toasts.length === 1);

        expect(useToasts.getState().toasts[0]).toMatchObject({
            kind: 'error',
            title: 'Could not restart this machine',
            description: 'The service exited with 1'
        });
    });
});
