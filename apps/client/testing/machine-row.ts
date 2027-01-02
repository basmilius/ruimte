import type { EndpointInfo } from '@ruimte/contracts';
import { act } from 'react';
import type { DesktopBridge } from '@/desktop/bridge';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { useUi } from '@/state/ui';
import { adoptEndpointInfo } from '@/workspace/server-info';
import { useWindow } from '@/workspace/window';
import { mount } from './dom';
import { installDesktop, removeDesktop } from './dom-helpers';
import { connectFakeMachine, type FakeMachine } from './fake-machine';

export function machineInfo(patch: Partial<EndpointInfo> = {}): EndpointInfo {
    return { id: 'machine-1', label: 'Studio', platform: 'darwin', version: '1.0.0', reachability: 'loopback', authenticated: false, ...patch };
}

/* Opens the settings of this machine on one row, in the desktop app. Resolves what closes them and takes the app down. */
export async function openMachineRow(
    machine: FakeMachine,
    info: EndpointInfo,
    row: `machines.machine.${string}`,
    desktop?: Partial<DesktopBridge>
): Promise<() => Promise<void>> {
    useWindow.getState().setBooting(false);
    const release = connectFakeMachine(machine);
    installDesktop(desktop);
    const page = mount();
    await page.renderApp();
    await act(async () => adoptEndpointInfo(LOCAL_ENDPOINT_ID, info));
    await act(async () => useUi.getState().setSettings({ open: true, section: 'machines', target: row }));

    return async () => {
        await act(async () => useUi.getState().setSettings({ open: false, target: null }));
        await page.unmount();
        release();
        removeDesktop();
    };
}
