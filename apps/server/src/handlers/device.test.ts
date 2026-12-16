import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ServerFrame } from '@ruimte/contracts';
import { DeviceControl } from '../devices/control.ts';
import { SIMULATOR } from '../devices/device-test-helpers.ts';
import { DeviceWatch } from '../devices/device-watch.ts';
import { type DeviceManager } from '../devices/manager.ts';
import { Dispatcher } from '../dispatcher.ts';
import type { ClientConnection } from '../wire.ts';
import { deviceArea } from './device.ts';

function request(type: string, payload: unknown = {}): string {
    return JSON.stringify({ id: type, type, payload });
}

const home = mkdtempSync(join(tmpdir(), 'ruimte-device-handlers-'));

afterAll(() => {
    rmSync(home, { recursive: true, force: true });
});

function setup(devices: DeviceManager, allowed: () => boolean) {
    const dispatcher = new Dispatcher();
    deviceArea({ devices, control: new DeviceControl(), watch: new DeviceWatch(devices), streamingAllowed: allowed, home }).handlers?.(dispatcher);
    const frames: ServerFrame[] = [];
    const client: ClientConnection = { id: 'client-1', send: (frame) => frames.push(frame) };
    return { dispatcher, frames, client };
}

describe('device handlers', () => {
    test('the machine policy refuses discovery and driving a device that was already open, before touching it', async () => {
        const touched: string[] = [];
        const devices = {
            survey() {
                touched.push('survey');
                return Promise.resolve([]);
            },
            input() {
                touched.push('input');
                return Promise.resolve();
            }
        } as unknown as DeviceManager;
        const { dispatcher, frames, client } = setup(devices, () => false);

        await dispatcher.handle(client, request('device.list'));
        expect(frames.at(-1)).toMatchObject({ ok: false, error: { code: 'streaming-disabled' } });

        await dispatcher.handle(
            client,
            request('device.input', { backendId: 'simctl', platform: 'ios', deviceId: 'phone-1', input: { kind: 'pointer', phase: 'down', x: 0.5, y: 0.25 } })
        );
        expect(frames.at(-1)).toMatchObject({ ok: false, error: { code: 'streaming-disabled' } });
        expect(touched).toEqual([]);
    });

    test('a client that went while its device opened is detached from it', async () => {
        const detached: string[] = [];
        const gone = { id: 'client-1', closed: false, send: () => undefined };
        const { dispatcher } = setup(
            {
                open: () => {
                    gone.closed = true;

                    return Promise.resolve({ streamId: 'device:stream-1' });
                },
                detachAll: (clientId: string) => void detached.push(clientId),
                resendFrame: () => undefined
            } as unknown as DeviceManager,
            () => true
        );

        await dispatcher.handle(gone, request('device.open', { backendId: 'simctl', platform: 'ios', deviceId: 'phone-1', stream: 'events' }));

        expect(detached).toEqual(['client-1']);
    });

    test('a device that opened has its picture sent again once the answer went, since a still screen sends no second one', async () => {
        const sent: string[] = [];
        const client: ClientConnection = { id: 'client-1', send: (frame) => void sent.push('ok' in frame ? 'reply' : 'event') };
        const { dispatcher } = setup(
            {
                open: () => {
                    sent.push('picture');

                    return Promise.resolve({ streamId: 'device:stream-1' });
                },
                resendFrame: (backendId: string, deviceId: string, clientId: string) => void sent.push(`picture again for ${backendId}/${deviceId}/${clientId}`)
            } as unknown as DeviceManager,
            () => true
        );

        await dispatcher.handle(client, request('device.open', { backendId: 'simctl', platform: 'ios', deviceId: 'phone-1', stream: 'events' }));

        expect(sent).toEqual(['picture', 'reply', 'picture again for simctl/phone-1/client-1']);
    });

    test("writes a person's capture under the machine's captures and answers its path and size", async () => {
        const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 4, 0xb6, 0, 0, 0x0a, 0x3e]);
        const devices = { capture: () => Promise.resolve(png) } as unknown as DeviceManager;
        const { dispatcher, frames, client } = setup(devices, () => true);

        await dispatcher.handle(client, request('device.capture', { backendId: 'simctl', platform: 'ios', deviceId: 'phone-1' }));

        const reply = frames.at(-1) as { ok: true; result: { path: string; width: number; height: number } };
        expect(reply.result).toMatchObject({ width: 1206, height: 2622 });
        expect(reply.result.path.startsWith(join(home, 'device-captures', 'phone-1-'))).toBe(true);
        expect(new Uint8Array(readFileSync(reply.result.path))).toEqual(png);
    });

    test("keeps a png another machine captured under this machine's captures, whatever the streaming policy, and refuses anything else", async () => {
        const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 4, 0xb6, 0, 0, 0x0a, 0x3e]);
        const { dispatcher, frames, client } = setup({} as DeviceManager, () => false);

        await dispatcher.handle(client, request('device.importCapture', { deviceId: 'phone-1', data: Buffer.from(png).toString('base64') }));
        const reply = frames.at(-1) as { ok: true; result: { path: string; width: number; height: number } };
        expect(reply.result).toMatchObject({ width: 1206, height: 2622 });
        expect(reply.result.path.startsWith(join(home, 'device-captures', 'placed', 'phone-1-'))).toBe(true);
        expect(new Uint8Array(readFileSync(reply.result.path))).toEqual(png);

        await dispatcher.handle(client, request('device.importCapture', { deviceId: 'phone-1', data: Buffer.from('<svg/>').toString('base64') }));
        expect(frames.at(-1)).toMatchObject({ ok: false, error: { code: 'device-capture-failed' } });
    });

    test('starts a recording into a new file under the captures and answers that file when it stops', async () => {
        const files: string[] = [];
        const devices = {
            startRecording: (_backendId: string, _platform: string, _deviceId: string, file: string) => {
                files.push(file);
                return Promise.resolve();
            },
            stopRecording: () => Promise.resolve(files[0]!)
        } as unknown as DeviceManager;
        const { dispatcher, frames, client } = setup(devices, () => true);
        const target = { backendId: 'android', platform: 'android', deviceId: 'Pixel_9' };

        await dispatcher.handle(client, request('device.record', { ...target, mode: 'start' }));
        expect(frames.at(-1)).toMatchObject({ ok: true, result: { recording: true } });
        await dispatcher.handle(client, request('device.record', { ...target, mode: 'stop' }));

        expect(files[0]!.startsWith(join(home, 'device-captures', 'Pixel_9-'))).toBe(true);
        expect(files[0]!.endsWith('.mp4')).toBe(true);
        expect(frames.at(-1)).toMatchObject({ ok: true, result: { recording: false, path: files[0] } });
    });

    test('lets a person pause an agent and read who operates what, whatever the streaming policy', async () => {
        const dispatcher = new Dispatcher();
        const control = new DeviceControl();
        deviceArea({ devices: {} as DeviceManager, control, watch: new DeviceWatch({} as DeviceManager), streamingAllowed: () => false, home }).handlers?.(
            dispatcher
        );
        const frames: ServerFrame[] = [];
        const client: ClientConnection = { id: 'client-1', send: (frame) => frames.push(frame) };
        control.admit(SIMULATOR, 'chat-1', { kind: 'swipe' });

        await dispatcher.handle(client, request('device.control', { backendId: 'simctl', deviceId: 'sim-1', mode: 'pause' }));
        expect(frames.at(-1)).toMatchObject({ ok: true, result: { backendId: 'simctl', deviceId: 'sim-1', nodeId: 'chat-1', state: 'paused' } });

        await dispatcher.handle(client, request('device.operations'));
        expect(frames.at(-1)).toMatchObject({ ok: true, result: { devices: [{ deviceId: 'sim-1', state: 'paused', step: { kind: 'swipe' } }] } });
        control.stop();
    });
});
