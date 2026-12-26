import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import type { ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { useEndpoints } from '@/state/endpoints';
import { useToasts } from '@/state/toasts';
import { buttonWithText } from '../../testing/device-dom';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { answerDevices, FAKE_SIMULATOR, referenceOf, type FakeDevices } from '../../testing/fake-devices';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const PHONE: ProjectView = { kind: 'device', id: 'phone', name: FAKE_SIMULATOR.name, device: referenceOf(FAKE_SIMULATOR) };

let machine: FakeMachine;
let devices: FakeDevices;
let workspace: FakeWorkspace;
let page: Mounted;

beforeEach(async () => {
    machine = new FakeMachine();
    devices = answerDevices(machine);
    workspace = await openFakeWorkspace(machine, { views: [PHONE] }, { activeViewId: PHONE.id, views: {} });
    useEndpoints.getState().setDirect('fake-machine', true);
    page = mount();
    await page.renderApp();
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
    devices.restore();
});

describe('a device view', () => {
    test('opens the device it names and paints its event frame through the image API', async () => {
        await until(() => machine.requests('device.open').length > 0);

        expect(machine.requests('device.open')[0]).toMatchObject({ backendId: 'simctl', platform: 'ios', deviceId: FAKE_SIMULATOR.deviceId });
        await until(() => page.host.querySelector(`canvas[aria-label="${FAKE_SIMULATOR.name} screen"]`) !== null);
        const previous = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
        const bitmap = { close: mock(() => {}) } as unknown as ImageBitmap;
        const decoded: Blob[] = [];
        const drawImage = mock(() => {});
        const context = spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as never);
        Object.defineProperty(globalThis, 'createImageBitmap', {
            configurable: true,
            value: async (blob: Blob) => {
                decoded.push(blob);
                return bitmap;
            }
        });
        try {
            await act(async () =>
                machine.emit('device.frame', {
                    backendId: 'simctl',
                    platform: 'ios',
                    deviceId: FAKE_SIMULATOR.deviceId,
                    sequence: 1,
                    width: 320,
                    height: 640,
                    data: '/9j/2Q=='
                })
            );
            await until(() => drawImage.mock.calls.length === 1);
            const canvas = page.host.querySelector('canvas')!;
            expect([canvas.width, canvas.height]).toEqual([320, 640]);
            expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 320, 640);
            expect(decoded).toHaveLength(1);
            expect(new Uint8Array(await decoded[0]!.arrayBuffer())).toEqual(new Uint8Array([255, 216, 255, 217]));
            expect(bitmap.close).toHaveBeenCalledTimes(1);
        } finally {
            context.mockRestore();
            if (previous) {
                Object.defineProperty(globalThis, 'createImageBitmap', previous);
            } else {
                Reflect.deleteProperty(globalThis, 'createImageBitmap');
            }
        }
    });

    test('says why the machine refused to start the device, and offers the start again', async () => {
        machine.answer('device.list', () => ({ devices: [{ ...FAKE_SIMULATOR, state: 'shutdown' as const }] }));
        machine.answer('device.boot', () => {
            throw new Error('The runtime is gone');
        });
        await act(async () => machine.emit('device.changed', {}));
        await until(() => buttonWithText('Start device') !== null);

        await clickOn(buttonWithText('Start device'));
        await until(() => useToasts.getState().toasts.length > 0);

        expect(useToasts.getState().toasts).toMatchObject([
            { kind: 'error', title: `Could not start ${FAKE_SIMULATOR.name}`, description: 'The runtime is gone' }
        ]);
        expect((buttonWithText('Start device') as HTMLButtonElement).disabled).toBe(false);
    });

    test.each([
        ['a trackpad scroll', { deltaY: 40, ctrlKey: false }, 'pointer'],
        ['a pinch', { deltaY: 10, ctrlKey: true }, 'multiPointer']
    ])('lifts the fingers of %s before it lets go of the device', async (_what, wheel, kind) => {
        await until(() => machine.requests('device.open').length > 0 && page.host.querySelector('canvas') !== null);
        const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: wheel.deltaY });
        // The page of the tests reads none of these off the init of a wheel event.
        for (const [name, value] of Object.entries({ clientX: 100, clientY: 100, ctrlKey: wheel.ctrlKey })) {
            Object.defineProperty(event, name, { value });
        }
        await act(async () => {
            page.host.querySelector('canvas')!.dispatchEvent(event);
        });

        await page.unmount();

        const sent = machine.sent.filter(({ type }) => type === 'device.input' || type === 'device.detach');
        expect(sent.at(0)?.payload).toMatchObject({ input: { kind, phase: 'down' } });
        expect(sent.at(-2)?.payload).toMatchObject({ input: { kind, phase: 'up' } });
        expect(sent.at(-1)?.type).toBe('device.detach');
    });
});
