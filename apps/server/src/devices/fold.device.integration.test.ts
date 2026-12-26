import { describe, expect, test } from 'bun:test';
import type { LiveStreamFrame } from '@ruimte/contracts';
import { locateAndroidSdk } from './android-sdk.ts';
import { checkoutAndroidBackend, checkoutSimulatorBackend } from './device-suite-test-helpers.ts';
import { DeviceManager, type DeviceBackend } from './manager.ts';

/*
 * Folds a foldable that is already running and checks that the picture changes size with it: an
 * iPhone Duo simulator (Xcode 27.1 with the iOS 27.1 runtime) and an emulator with a hinge, such as
 * a Pixel Fold. It leaves the device folded the way the test ends, so run it on spare ones.
 */
const simulators = checkoutSimulatorBackend();
const duo =
    simulators === null
        ? undefined
        : (await simulators.list().catch(() => [])).find((device) => device.state === 'booted' && device.capabilities.tools?.includes('fold'));

const sdk = locateAndroidSdk();
const emulators = checkoutAndroidBackend();
const fold =
    sdk === null
        ? undefined
        : (await emulators.list().catch(() => [])).find((device) => device.state === 'booted' && device.capabilities.tools?.includes('fold'));

async function sizeAfter(manager: DeviceManager, streamId: string, frames: LiveStreamFrame[], change: () => Promise<unknown>): Promise<string> {
    await change();
    const before = frames.length;
    for (let turn = 0; turn < 100 && frames.length <= before + 5; turn += 1) {
        await Bun.sleep(100);
    }
    const last = frames.at(-1)!;
    expect(manager.streams.format(streamId)).not.toBeNull();
    return `${last.width}x${last.height}`;
}

async function foldTest(backend: DeviceBackend, device: NonNullable<typeof duo>): Promise<void> {
    const manager = new DeviceManager([backend]);
    const frames: LiveStreamFrame[] = [];
    manager.subscribe('test', (event) => {
        if (event.event === 'device.frame') {
            const header = event.payload as { width: number; height: number; sequence: number };
            frames.push({ ...header, data: new Uint8Array() });
        }
    });
    const opened = await manager.open(device.backendId, device.platform, device.deviceId, 'test', 'events', ['jpeg', 'hevc', 'h264']);
    try {
        const target = { backendId: device.backendId, platform: device.platform, deviceId: device.deviceId } as const;
        const closed = await sizeAfter(manager, opened.streamId, frames, () => manager.action({ ...target, action: 'setFold', value: 'closed' }));
        const open = await sizeAfter(manager, opened.streamId, frames, () => manager.action({ ...target, action: 'setFold', value: 'open' }));

        expect(closed).not.toBe(open);
    } finally {
        manager.detachAll('test');
    }
}

describe.skipIf(duo === undefined)('an iPhone Duo simulator', () => {
    test('shows the cover when closed and the inner panel when open', async () => {
        await foldTest(simulators!, duo!);
    });
});

describe.skipIf(fold === undefined)('an Android emulator with a hinge', () => {
    test('streams the new screen size after it folds and unfolds', async () => {
        await foldTest(emulators, fold!);
    });
});
