import { describe, expect, test } from 'bun:test';
import { GPU_SETTLE_MS, GpuCrashes, gpuOf, type GpuReport, type GpuState } from './gpu-crashes';

describe('GpuCrashes', () => {
    test('reports a burst once with its last state, and keeps counting through the run', async () => {
        const timers: Array<{ run: () => void; ms: number }> = [];
        const reports: Array<{ exitCode: number; gpu: GpuReport }> = [];
        let state: GpuState = { compositing: 'enabled' };

        const crashes = new GpuCrashes({
            state: () => Promise.resolve(state),
            report: (crash, gpu) => reports.push({ exitCode: crash.exitCode, gpu }),
            later: (run, ms) => timers.push({ run, ms })
        });

        crashes.crashed({ reason: 'crashed', exitCode: 34 });
        crashes.crashed({ reason: 'crashed', exitCode: 35 });

        expect(timers.map((timer) => timer.ms)).toEqual([GPU_SETTLE_MS]);
        expect(reports).toEqual([]);

        timers[0]?.run();
        await Promise.resolve();
        await Promise.resolve();

        expect(reports).toEqual([{ exitCode: 35, gpu: { compositing: 'enabled', crashes: 2 } }]);

        state = { compositing: 'disabled_software' };
        crashes.crashed({ reason: 'crashed', exitCode: 34 });
        timers[1]?.run();
        await Promise.resolve();
        await Promise.resolve();

        expect(reports[1]).toEqual({ exitCode: 34, gpu: { compositing: 'disabled_software', crashes: 3 } });
    });
});

describe('gpuOf', () => {
    test('names the active GPU and its driver', () => {
        const info = {
            gpuDevice: [
                { active: false, vendorId: 0x8086, deviceId: 0x46a6 },
                { active: true, vendorId: 0x10de, deviceId: 0x2684, driverVersion: '32.0.15.6094' }
            ]
        };

        expect(gpuOf(info)).toEqual({ vendor: '0x10de', device: '0x2684', driver: '32.0.15 build 6094' });
    });

    test('says nothing of an answer it cannot read', () => {
        expect(gpuOf(null)).toEqual({});
        expect(gpuOf({ gpuDevice: 'none' })).toEqual({});
        expect(gpuOf({ gpuDevice: [{ active: true, driverVersion: '' }] })).toEqual({});
    });
});
