import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import type { DeviceDetail, LiveFrameHeader, RequestType } from '@ruimte/contracts';
import type { LiveFrameHandler } from '@/transport-api/transport';
import { PLAIN_SIMULATOR as phone } from '../../../testing/fake-devices';
import { FakeMachine } from '../../../testing/fake-machine';
import { turnOver } from '../../../testing/settle';
import { DeviceClient } from './device-client';
import { powerKey, useDevicePowers } from './device-power';
import { useDevices } from './state';

class DeviceMachine extends FakeMachine {
    streamId = 'device:stream-1';
    unavailable = [{ platform: 'android' as const, code: 'adb-unavailable', message: 'adb was not found' }];

    constructor() {
        super();
        const detail = (): DeviceDetail => ({
            backendId: phone.backendId,
            platform: phone.platform,
            deviceId: phone.deviceId,
            settings: { appearance: 'dark' }
        });

        this.answersOnly([]);
        this.answer('device.list', () => ({ devices: [phone], unavailable: this.unavailable }));
        this.answer('device.open', () => ({ ...phone, streamId: this.streamId }));
        this.answer('device.boot', () => phone);
        this.answer('device.shutdown', () => ({ ...phone, state: 'shutdown' as const }));
        this.answer('device.power', () => ({ power: { level: 14, plugged: false, charging: false } }));
        this.answer('device.detail', detail);
        this.answer('device.action', detail);
    }
}

// A link that reads live frames, so a client asks for its pictures in binary.
class LiveMachine extends DeviceMachine {
    private readonly liveHandlers = new Set<LiveFrameHandler<'device.frame'>>();

    onLiveFrame<E extends 'device.frame' | 'browser.frame'>(event: E, handler: LiveFrameHandler<E>): () => void {
        if (event !== 'device.frame') {
            return () => undefined;
        }
        const live = handler as unknown as LiveFrameHandler<'device.frame'>;
        this.liveHandlers.add(live);
        return () => this.liveHandlers.delete(live);
    }

    emitLive(header: LiveFrameHeader<'device.frame'>, bytes: Uint8Array): void {
        for (const handler of this.liveHandlers) {
            handler(header, bytes);
        }
    }
}

function listReads(transport: DeviceMachine): number {
    return transport.sent.filter((call) => call.type === 'device.list').length;
}

beforeEach(() => useDevices.setState({ byEndpoint: {} }));
afterEach(() => jest.useRealTimers());

describe('DeviceClient', () => {
    test('discovers devices and applies lifecycle changes to the machine row', async () => {
        const transport = new DeviceMachine();
        const client = new DeviceClient('machine-1', transport);

        await client.refresh();
        expect(useDevices.getState().byEndpoint['machine-1']?.devices).toEqual([phone]);
        expect(useDevices.getState().byEndpoint['machine-1']?.unavailable).toEqual(transport.unavailable);
        await client.shutdown(phone);
        expect(useDevices.getState().byEndpoint['machine-1']?.devices[0]?.state).toBe('shutdown');
        client.dispose();
    });

    test('reads again when the machine says the devices changed, and asks it to say so only while watched', async () => {
        jest.useFakeTimers();
        const transport = new DeviceMachine();
        transport.answersOnly(['device.watch']);
        const client = new DeviceClient('machine-1', transport);
        const asked = (type: RequestType): number => transport.sent.filter((call) => call.type === type).length;
        const stopFirst = client.watch();
        const stopSecond = client.watch();
        await turnOver();
        expect(listReads(transport)).toBe(1);
        expect(asked('device.watch')).toBe(1);

        jest.advanceTimersByTime(60_000);
        await turnOver();
        expect(listReads(transport)).toBe(1);

        transport.emit('device.changed', {});
        await turnOver();
        expect(listReads(transport)).toBe(2);

        stopFirst();
        expect(asked('device.unwatch')).toBe(0);

        stopSecond();
        await turnOver();
        expect(asked('device.unwatch')).toBe(1);
        transport.emit('device.changed', {});
        await turnOver();
        expect(listReads(transport)).toBe(2);
        client.dispose();
    });

    test('a change told while a read is out is read once more after it, never folded into that read', async () => {
        const transport = new DeviceMachine();
        transport.answersOnly(['device.watch']);
        const answer = transport.request.bind(transport);
        let release: () => void = () => undefined;
        const held = new Promise<void>((resolve) => {
            release = resolve;
        });
        transport.request = async (type, payload) => {
            if (type === 'device.list' && listReads(transport) === 0) {
                await held;
            }

            return answer(type, payload);
        };
        const client = new DeviceClient('machine-1', transport);
        const stop = client.watch();
        transport.emit('device.changed', {});
        transport.emit('device.changed', {});
        await turnOver();

        expect(listReads(transport)).toBe(0);

        release();
        await turnOver();
        await turnOver();

        expect(listReads(transport)).toBe(2);

        stop();
        client.dispose();
    });

    test('asks again after the link came back', async () => {
        const transport = new DeviceMachine();
        transport.answersOnly(['device.watch']);
        const client = new DeviceClient('machine-1', transport);
        const stop = client.watch();
        await turnOver();
        transport.drop();
        transport.reopen();
        await turnOver();

        expect(transport.sent.filter((call) => call.type === 'device.watch')).toHaveLength(2);
        stop();
        client.dispose();
    });

    test('reads a machine from before device.watch on a clock while watched and stops after the last watcher', async () => {
        jest.useFakeTimers();
        const transport = new DeviceMachine();
        const client = new DeviceClient('machine-1', transport);
        const stopFirst = client.watch();
        const stopSecond = client.watch();
        await turnOver();
        expect(listReads(transport)).toBe(1);

        jest.advanceTimersByTime(1_000);
        await turnOver();
        expect(listReads(transport)).toBe(2);

        stopFirst();
        jest.advanceTimersByTime(1_000);
        await turnOver();
        expect(listReads(transport)).toBe(3);

        stopSecond();
        jest.advanceTimersByTime(1_000);
        await turnOver();
        expect(listReads(transport)).toBe(3);
        client.dispose();
    });

    test("reads a phone's power at once and once a minute while watched, again after a fake level, and never on an older machine", async () => {
        jest.useFakeTimers();
        const transport = new DeviceMachine();
        transport.answersOnly(['device.power']);
        const client = new DeviceClient('machine-1', transport);
        const reads = (): number => transport.sent.filter((call) => call.type === 'device.power').length;
        const stopFirst = client.watchPower(phone);
        const stopSecond = client.watchPower(phone);
        await turnOver();
        expect(reads()).toBe(1);
        expect(useDevicePowers.getState()[powerKey('machine-1', phone)]).toEqual({ level: 14, plugged: false, charging: false });

        jest.advanceTimersByTime(60_000);
        await turnOver();
        expect(reads()).toBe(2);

        await client.action({
            backendId: phone.backendId,
            platform: phone.platform,
            deviceId: phone.deviceId,
            action: 'setBattery',
            level: 50,
            charging: true
        });
        await turnOver();
        expect(reads()).toBe(3);

        stopFirst();
        stopSecond();
        jest.advanceTimersByTime(60_000);
        await turnOver();
        expect(reads()).toBe(3);
        client.dispose();

        const older = new DeviceMachine();
        const stop = new DeviceClient('machine-2', older).watchPower(phone);
        await turnOver();
        expect(older.sent.some((call) => call.type === 'device.power')).toBe(false);
        stop();
    });

    test("reads a phone's power when the machine says something changed, and on no clock", async () => {
        jest.useFakeTimers();
        const transport = new DeviceMachine();
        transport.answersOnly(['device.power', 'device.watch']);
        const client = new DeviceClient('machine-1', transport);
        const reads = (): number => transport.sent.filter((call) => call.type === 'device.power').length;
        const stop = client.watchPower(phone);
        await turnOver();
        expect(reads()).toBe(1);

        jest.advanceTimersByTime(120_000);
        await turnOver();
        expect(reads()).toBe(1);

        transport.emit('device.changed', {});
        await turnOver();
        expect(reads()).toBe(2);
        stop();
        client.dispose();
    });

    test('shares one remote attachment between two mounted surfaces', async () => {
        const transport = new DeviceMachine();
        const client = new DeviceClient('machine-1', transport);

        expect(await client.open(phone)).toBe('device:stream-1');
        expect(await client.open(phone)).toBe('device:stream-1');
        expect(transport.sent.filter((call) => call.type === 'device.open')).toHaveLength(1);
        await client.detach(phone);
        expect(transport.sent.some((call) => call.type === 'device.detach')).toBe(false);
        await client.detach(phone);
        expect(transport.sent.at(-1)?.type).toBe('device.detach');
        client.dispose();
    });

    test('a device left while it was opening is let go of once the machine opened it, and one opened again stays', async () => {
        const transport = new DeviceMachine();
        const client = new DeviceClient('machine-1', transport);
        const answers: Array<() => void> = [];
        const answer = transport.request.bind(transport);
        transport.request = async (type, payload) => {
            const result = await answer(type, payload);
            if (type === 'device.open') {
                await new Promise<void>((resolve) => answers.push(resolve));
            }
            return result;
        };
        const detached = (): number => transport.sent.filter((call) => call.type === 'device.detach').length;

        const left = client.open(phone, 'events');
        await client.detach(phone);
        expect(detached()).toBe(0);
        await turnOver();
        answers.shift()!();
        await left;
        expect(detached()).toBe(1);

        const first = client.open(phone, 'events');
        await client.detach(phone);
        const second = client.open(phone, 'events');
        await turnOver();
        answers.forEach((resolve) => resolve());
        await Promise.all([first, second]);
        expect(detached()).toBe(1);
        client.dispose();
    });

    test('a surface the machine refused does not take the device from another one when it goes', async () => {
        const transport = new DeviceMachine();
        const client = new DeviceClient('machine-1', transport);
        const answer = transport.request.bind(transport);
        transport.request = () => Promise.reject(new Error('The simulator is busy'));
        await expect(client.open(phone, 'events')).rejects.toThrow('The simulator is busy');
        transport.request = answer;

        await client.open(phone, 'events');
        await client.detach(phone);
        expect(transport.sent.map((call) => call.type)).toEqual(['device.open']);
        await client.detach(phone);
        expect(transport.sent.map((call) => call.type)).toEqual(['device.open', 'device.detach']);
        client.dispose();
    });

    test('delivers event frames and restores the event stream after reconnect', async () => {
        const transport = new DeviceMachine();
        const client = new DeviceClient('machine-1', transport);
        const frames: number[][] = [];
        const stop = client.onFrame(phone, (frame) => frames.push([...frame.data]));

        await client.open(phone, 'events');
        transport.emit('device.frame', {
            deviceId: phone.deviceId,
            backendId: phone.backendId,
            platform: phone.platform,
            sequence: 1,
            width: 1179,
            height: 2556,
            data: 'AQID'
        });
        expect(frames).toEqual([[1, 2, 3]]);

        transport.drop();
        transport.reopen();
        await Promise.resolve();
        const opened = { backendId: 'simctl', platform: 'ios', deviceId: 'phone-1', stream: 'events', formats: ['jpeg', 'hevc', 'h264'] } as const;
        expect(transport.requests('device.open')).toEqual([opened, opened] as never);
        stop();
        client.dispose();
    });

    test('asks for binary frames over a transport that reads them, and draws their bytes', async () => {
        const transport = new LiveMachine();
        const client = new DeviceClient('machine-1', transport);
        const frames: number[][] = [];
        const stop = client.onFrame(phone, (frame) => frames.push([...frame.data]));

        await client.open(phone, 'events');
        transport.emitLive(
            { deviceId: phone.deviceId, backendId: phone.backendId, platform: phone.platform, sequence: 1, width: 1179, height: 2556 },
            new Uint8Array([4, 5])
        );

        expect(frames).toEqual([[4, 5]]);
        expect(transport.sent).toContainEqual({
            type: 'device.open',
            payload: { backendId: 'simctl', platform: 'ios', deviceId: 'phone-1', stream: 'events', binary: true, formats: ['jpeg', 'hevc', 'h264'] }
        });
        stop();
        client.dispose();
    });

    test('publishes a replaced HTTP stream id after reconnect', async () => {
        const transport = new DeviceMachine();
        const client = new DeviceClient('machine-1', transport);
        const streamIds: string[] = [];
        const stop = client.onStream(phone, (streamId) => streamIds.push(streamId));

        await client.open(phone);
        transport.streamId = 'device:stream-2';
        transport.drop();
        transport.reopen();
        await turnOver();

        expect(streamIds).toEqual(['device:stream-1', 'device:stream-2']);
        stop();
        client.dispose();
    });
});
