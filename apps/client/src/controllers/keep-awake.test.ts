import { afterEach, describe, expect, test } from 'bun:test';
import { closedLidOf, keepAwakeAvailable, keepAwakeToMove, startKeepAwakeMove, type KeepAwakeSettings } from '@/controllers/keep-awake';
import type { DesktopBridge } from '@/desktop/bridge';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { serverInfoOf, useServers, type ServerInfo } from '@/state/server';
import { useSettings } from '@/state/settings';
import { machineBridge } from '../../testing/machine-bridge';

function settings(keepAwake: KeepAwakeSettings['keepAwake'], patch: Partial<KeepAwakeSettings> = {}): KeepAwakeSettings {
    return {
        keepAwake,
        keepAwakeOnBattery: false,
        keepAwakeDisplay: false,
        ...patch
    };
}

const scope = globalThis as unknown as { window?: { ruimteDesktop?: Partial<DesktopBridge> } };

function machine(patch: Partial<ServerInfo>): ServerInfo {
    return { ...serverInfoOf('nobody'), keepAwakeAvailable: true, ...patch };
}

describe('whether keep awake is offered', () => {
    afterEach(() => {
        delete scope.window;
    });

    test('on a Mac that runs a machine, before that machine has answered', () => {
        scope.window = { ruimteDesktop: { platform: 'darwin', machine: machineBridge('local') } };
        expect(keepAwakeAvailable()).toBe(true);
    });

    test('not when this app runs no machine, whatever the shell can do', () => {
        scope.window = { ruimteDesktop: { platform: 'darwin', machine: machineBridge('none') } };
        expect(keepAwakeAvailable()).toBe(false);
    });
});

describe('moving the setting this client kept to its machine', () => {
    test('chooses the local setting only for a machine still at its defaults', () => {
        const local = settings('working', { keepAwakeOnBattery: true });
        expect(keepAwakeToMove(machine({ keepAwake: 'off' }), local)).toEqual(local);
        expect(keepAwakeToMove(machine({ keepAwake: 'off' }), settings('off'))).toBeNull();
    });

    test('a machine someone already set keeps what it has, and this client only drops its own', () => {
        expect(keepAwakeToMove(machine({ keepAwake: 'always' }), settings('working'))).toEqual(settings('off'));
    });

    test('nothing moves to a machine that cannot hold a block', () => {
        expect(keepAwakeToMove(machine({ keepAwake: 'off', keepAwakeAvailable: false }), settings('working'))).toBeNull();
    });

    test('a machine without a link takes nothing, so the setting stays here for the next try', async () => {
        scope.window = { ruimteDesktop: { platform: 'darwin', machine: machineBridge('local') } };
        useSettings.setState(settings('working'));
        useServers.setState({ byEndpoint: { [LOCAL_ENDPOINT_ID]: machine({ keepAwake: 'off' }) } });

        const stop = startKeepAwakeMove();
        await new Promise((resolve) => setImmediate(resolve));

        expect(useSettings.getState().keepAwake).toBe('working');
        stop();
        delete scope.window;
        useServers.setState({ byEndpoint: {} });
        useSettings.setState(settings('off'));
    });
});

describe('the closed lid', () => {
    test('offered only by a machine that holds keep awake and says it can keep its lid open', () => {
        expect(closedLidOf(machine({ keepAwake: 'working', keepAwakeLidAvailable: true }))).toEqual({ offered: true, rule: false, on: false });
        expect(closedLidOf(machine({ keepAwakeAvailable: false, keepAwakeLidAvailable: true })).offered).toBe(false);
        expect(closedLidOf(machine({ keepAwake: 'working', keepAwakeLidAvailable: false })).offered).toBe(false);
        expect(closedLidOf(undefined)).toEqual({ offered: false, rule: false, on: false });
    });

    test('a switch left on reads as off while the rule is missing', () => {
        const info = machine({ keepAwake: 'always', keepAwakeLidAvailable: true, keepAwakeLidClosed: true });
        expect(closedLidOf(info).on).toBe(false);
        expect(closedLidOf({ ...info, keepAwakeLidRule: true })).toEqual({ offered: true, rule: true, on: true });
    });
});
