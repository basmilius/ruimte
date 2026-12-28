import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DeviceDriver } from './agent-driver.ts';
import { deviceToolCaller } from './device-suite-test-helpers.ts';
import { OPEN_GATE } from './device-test-helpers.ts';
import { IosSimulatorBackend } from './ios-simulator.ts';
import { DeviceManager } from './manager.ts';
import { physicalStreamHelperPath } from './physical-stream-source.ts';
import { createTreeLauncher, SimulatorTreeReader } from './simulator-tree.ts';

/*
 * A simulator somebody booted already, read through the bridge a release build of this checkout left
 * in its target folder. It only reads, so it may run against a simulator a person is using.
 */
const launcher =
    process.platform === 'darwin' ? createTreeLauncher(physicalStreamHelperPath(false, process.execPath, resolve(import.meta.dir, '../../..'))) : null;
const simulators = launcher === null ? null : new IosSimulatorBackend(undefined, null, undefined, (udid) => new SimulatorTreeReader(udid, launcher));
const booted = simulators === null ? undefined : (await simulators.list().catch(() => [])).find((device) => device.state === 'booted');

const home = await mkdtemp(join(tmpdir(), 'ruimte-device-tree-'));
const manager = new DeviceManager(simulators === null ? [] : [simulators]);
const driver = new DeviceDriver({ home, manager, gate: OPEN_GATE });
const device = deviceToolCaller(home, driver, () => booted);

afterAll(async () => {
    driver.releaseAll();
    await rm(home, { recursive: true, force: true });
});

describe.skipIf(booted === undefined)('device_state on a booted simulator', () => {
    test('prints the elements of the app in front, and reads them again quickly from the same bridge', async () => {
        const first = await device('device_state');
        expect(first).toContain('can\ttree\tyes');
        const [, count, size] = first.find((line) => line.startsWith('elements\t'))!.split('\t');
        expect(Number(count)).toBeGreaterThan(0);
        const shot = (await device('device_shot'))[0]!.split('\t')[2];
        expect(size).toBe(shot);
        expect(first.find((line) => line.startsWith('tree\t'))).toMatch(/^tree\t\[0\] Application/);

        const started = performance.now();
        const second = await device('device_state');
        expect(performance.now() - started).toBeLessThan(2_000);
        expect(second).toContain('can\ttree\tyes');
    }, 30_000);
});
