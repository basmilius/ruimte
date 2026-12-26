import { resolve } from 'node:path';
import type { DeviceInfo, ProjectContent } from '@ruimte/contracts';
import type { AgentHost } from '../agent-calls/host.ts';
import { toolAnswer, toolCall } from '../tools/tool-test-helpers.ts';
import type { DeviceDriver } from './agent-driver.ts';
import { AndroidBackend } from './android.ts';
import { createDeviceHelperLauncher, type DeviceHelperLauncher } from './helper-source.ts';
import { IosSimulatorBackend } from './ios-simulator.ts';
import { ScrcpyServerFile, scrcpyServerDirectory } from './scrcpy-server.ts';
import { adbScrcpyHost, ScrcpySource } from './scrcpy-source.ts';

/* What the suites against a real device share: the backends as this checkout runs them, and an agent beside a device node. */

export function checkoutDeviceHelper(): DeviceHelperLauncher {
    return createDeviceHelperLauncher([process.execPath, resolve(import.meta.dir, '../main.ts'), 'device-helper']);
}

/* Null on a machine that runs no simulators. */
export function checkoutSimulatorBackend(): IosSimulatorBackend | null {
    return process.platform === 'darwin' ? new IosSimulatorBackend(undefined, checkoutDeviceHelper()) : null;
}

export function checkoutAndroidBackend(): AndroidBackend {
    const server = new ScrcpyServerFile(scrcpyServerDirectory(false, process.execPath, resolve(import.meta.dir, '../..')), true);

    return new AndroidBackend({ createSource: (adb, serial) => new ScrcpySource(adbScrcpyHost(adb, serial), () => server.path()) });
}

function trialContent(device: DeviceInfo | undefined): ProjectContent {
    return {
        name: 'trial',
        color: '#123456',
        views: [
            {
                kind: 'canvas',
                id: 'main',
                name: 'Canvas',
                nodes: [
                    { id: 'chat-1', kind: 'chat', title: 'Tester', x: 0, y: 0, w: 560, h: 360 },
                    {
                        id: 'phone-1',
                        kind: 'device',
                        title: 'Phone',
                        x: 700,
                        y: 0,
                        w: 400,
                        h: 800,
                        device: { platform: device?.platform ?? 'ios', kind: 'simulator', name: device?.name ?? '-', runtime: device?.runtime ?? '-' }
                    }
                ],
                texts: [],
                edges: [{ id: 'edge-1', from: 'phone-1', to: 'chat-1' }],
                layouts: []
            }
        ]
    };
}

/* Calls a device tool as a chat beside a node of the `booted` device, and answers its lines. */
export function deviceToolCaller(
    home: string,
    driver: DeviceDriver,
    booted: () => DeviceInfo | undefined
): (tool: string, input?: Record<string, unknown>) => Promise<string[]> {
    const host = {
        projects: {
            locate: () => ({ projectId: 'p1', folder: home, standing: 'node', canvasId: 'main' }),
            read: async () => trialContent(booted()),
            machineOfNode: () => null
        },
        untrusted: { node: () => false, inFolder: () => false, fromPeer: () => false },
        devices: driver
    } as unknown as AgentHost;

    return async (tool, input = {}) => (await toolAnswer(tool, { device: 'phone-1', ...input }, toolCall('chat-1', host))).lines;
}
