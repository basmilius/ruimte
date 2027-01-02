import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { act } from 'react';
import type { BackgroundServiceState } from '@/desktop/bridge';
import { protocolRefusal } from '@/transport/protocol';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

function serviceState(patch: Partial<BackgroundServiceState> = {}): BackgroundServiceState {
    return { support: 'supported', keepRunning: true, owner: 'service', failure: null, linger: null, pendingRestart: { work: 2, answered: true }, ...patch };
}

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let restarts: number;

function installShell(state: BackgroundServiceState): void {
    installDesktop({
        claimWindow: async () => false,
        openWindow: () => undefined,
        backgroundService: {
            state: async () => state,
            onState: () => () => undefined,
            setKeepRunning: async () => state,
            enableLinger: async () => state,
            stopMachine: () => undefined,
            restartNow: async () => {
                restarts += 1;
                return serviceState({ pendingRestart: null });
            }
        }
    });
}

async function openWorkspaceOnThisComputer(): Promise<void> {
    machine = new FakeMachine();
    workspace = await openFakeWorkspace(machine, { views: [] }, { activeViewId: null, views: {} }, {}, { thisMachine: true });
    page = mount();
    await page.renderApp();
}

beforeEach(() => {
    restarts = 0;
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
    removeDesktop();
});

describe('the screen over a workspace whose machine is this computer and was refused as older', () => {
    test('offers to restart it, and restarts it only once a person confirms', async () => {
        installShell(serviceState());
        await openWorkspaceOnThisComputer();
        await act(async () => machine.lose(protocolRefusal('daemon-older')));
        await until(() => buttonWithText('Restart machine') !== null);

        await clickOn(buttonWithText('Restart machine'));
        await until(() => buttonWithText('Restart now') !== null);
        expect(restarts).toBe(0);
        await clickOn(buttonWithText('Restart now'));
        await until(() => restarts === 1);
    });
});
