import { afterEach, describe, expect, test } from 'bun:test';
import type { DeviceAgentStep, DeviceOperated } from '@ruimte/contracts';
import { FakeMachine } from '../../testing/fake-machine';
import { FakePool } from '../../testing/fake-pool';
import { settleAll } from '../../testing/settle';
import { startDeviceOperatedWatch, stepWords, stripLook, tapPoint, useDeviceOperated } from './operated';

function step(kind: string, more: Partial<DeviceAgentStep> = {}): DeviceAgentStep {
    return { kind, description: kind, seq: 1, ...more };
}

function operated(state: DeviceOperated['state'], more: Partial<DeviceOperated> = {}): DeviceOperated {
    return {
        backendId: 'simctl',
        deviceId: 'sim-1',
        nodeId: 'chat-1',
        state,
        step: step('tap', { x: 0.5, y: 0.25 }),
        ...more
    };
}

describe('the words of the strip', () => {
    test('follow the last step while the agent operates the device', () => {
        expect(stepWords(step('tap'), 'ios')).toBe('Tapping');
        expect(stepWords(step('launch', { target: 'com.apple.Preferences' }), 'ios')).toBe('Opening com.apple.Preferences');
        expect(stepWords(step('button', { target: 'home' }), 'ios')).toBe('Pressing Home');
    });

    test('name the buttons of an Android device its own way', () => {
        expect(stepWords(step('button', { target: 'lock' }), 'ios')).toBe('Pressing Lock');
        expect(stepWords(step('button', { target: 'lock' }), 'android')).toBe('Pressing Power');
        expect(stepWords(step('button', { target: 'crown' }), 'android')).toBe('Pressing crown');
    });

    test('read a step this client does not know as the machine described it', () => {
        expect(stepWords(step('pinch', { description: 'pinch out' }), 'ios')).toBe('pinch out');
    });

    test('offer pause and take over while the agent acts, and resume while the person holds the device', () => {
        expect(stripLook(operated('running'), 'ios')).toEqual({ words: 'Tapping', tone: 'accent', actions: ['pause', 'takeOver'] });
        expect(stripLook(operated('paused'), 'ios')).toEqual({ words: 'Paused', tone: 'muted', actions: ['resume'] });
        expect(stripLook(operated('takenOver'), 'ios')).toEqual({ words: 'You have control', tone: 'muted', actions: ['resume'] });
        expect(stripLook(operated('running', { step: null }), 'ios').words).toBe('Working');
    });
});

describe('the point of a tap', () => {
    test('lands on the drawn screen in whole pixels, and only for a tap', () => {
        const screen = { left: 10, top: 20, width: 201, height: 400 };
        expect(tapPoint(step('tap', { x: 0.5, y: 0.25 }), screen)).toEqual({ x: 111, y: 120 });
        expect(tapPoint(step('swipe'), screen)).toBeNull();
        expect(tapPoint(null, screen)).toBeNull();
    });
});

function machineWith(devices: DeviceOperated[]): FakeMachine {
    const machine = new FakeMachine();
    machine.answer('device.operations', () => ({ devices }));

    return machine;
}

const stops: (() => void)[] = [];
afterEach(() => {
    stops.splice(0).forEach((stop) => stop());
});

function devicesOf(endpointId: string) {
    return Object.values(useDeviceOperated.getState().byEndpoint[endpointId] ?? {});
}

describe('the devices agents operate', () => {
    test('are asked for once the socket is open, follow every step, and drop a device once the agent let go', async () => {
        const link = machineWith([operated('paused')]);
        stops.push(startDeviceOperatedWatch(new FakePool({ 'machine-1': link })));
        await settleAll();
        expect(devicesOf('machine-1').map((entry) => entry.state)).toEqual(['paused']);

        link.emit('device.operated', operated('running', { step: step('swipe', { seq: 2 }) }));
        expect(devicesOf('machine-1')).toMatchObject([{ state: 'running', step: { kind: 'swipe' } }]);

        link.emit('device.operated', operated('ended'));
        expect(devicesOf('machine-1')).toEqual([]);
    });

    test('are forgotten with the socket', async () => {
        const link = machineWith([operated('running')]);
        stops.push(startDeviceOperatedWatch(new FakePool({ 'machine-2': link })));
        await settleAll();
        expect(devicesOf('machine-2')).toHaveLength(1);
        stops.pop()?.();
        expect(useDeviceOperated.getState().byEndpoint['machine-2']).toBeUndefined();
    });
});
