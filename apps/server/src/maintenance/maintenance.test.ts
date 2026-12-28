import { describe, expect, test } from 'bun:test';
import { ManualTimers } from '../computer/computer-test-helpers.ts';
import { turnOver } from '../testing/settle.ts';
import { Maintenance, type MaintenanceOptions, type Reclaimed, type Sweeper } from './maintenance.ts';

const HOUR_MS = 60 * 60 * 1000;

/* A sweeper whose passes end only when the test lets them. */
function heldSweeper(name = 'screenshots') {
    const calls: number[] = [];
    const releases: Array<(reclaimed: Reclaimed) => void> = [];
    const signals: AbortSignal[] = [];

    const sweeper: Sweeper = {
        name,
        sweep: (now, signal) => {
            calls.push(now);
            signals.push(signal);

            return new Promise((resolve) => releases.push(resolve));
        }
    };

    const release = async (reclaimed: Reclaimed = { files: 0, bytes: 0 }): Promise<void> => {
        releases.shift()?.(reclaimed);
        await turnOver();
    };

    return { sweeper, calls, signals, release };
}

function maintenance(overrides: Partial<MaintenanceOptions> & Pick<MaintenanceOptions, 'sweepers'>) {
    const timers = new ManualTimers();
    const logs: string[] = [];
    const state = { idle: true, now: 1_000 };

    const instance = new Maintenance({
        idle: () => state.idle,
        now: () => state.now,
        log: (line) => logs.push(line),
        timers,
        ...overrides
    });

    return { instance, timers, logs, state };
}

describe('Maintenance', () => {
    test('sweeps at the start and again each hour after the pass before ended, never two at once', async () => {
        const held = heldSweeper();
        const { instance, timers, state, logs } = maintenance({ sweepers: [held.sweeper] });
        instance.start();
        instance.start();

        expect(held.calls).toEqual([1_000]);
        expect(timers.waiting).toBe(0);

        await held.release({ files: 2, bytes: 300 });

        expect(timers.waiting).toBe(1);
        expect(timers.waitingFor(HOUR_MS)).toBe(1);
        expect(logs).toEqual(['Maintenance took away 2 expired screenshots (300 bytes)']);

        state.now = 5_000;
        timers.advance(HOUR_MS);

        expect(held.calls).toEqual([1_000, 5_000]);
        expect(timers.waiting).toBe(0);

        await held.release();

        expect(timers.waiting).toBe(1);
    });

    test('skips a pass while the machine is busy and tries again at the next', async () => {
        const held = heldSweeper();
        const { instance, timers, state } = maintenance({ sweepers: [held.sweeper] });
        state.idle = false;
        instance.start();
        await turnOver();

        expect(held.calls).toEqual([]);
        expect(timers.waiting).toBe(1);

        state.idle = true;
        timers.advance(HOUR_MS);

        expect(held.calls).toHaveLength(1);
    });

    test('a machine that cannot say whether it is idle skips the pass, logs why and tries again at the next', async () => {
        const held = heldSweeper();

        const idle = (): boolean => {
            throw new Error('no list');
        };

        const { instance, timers, logs } = maintenance({ sweepers: [held.sweeper], idle });
        instance.start();
        await turnOver();

        expect(held.calls).toEqual([]);
        expect(logs).toEqual(['Asking whether the machine is idle failed: no list']);
        expect(timers.waiting).toBe(1);
    });

    test('a sweeper that fails is logged and the next one still runs', async () => {
        const after = heldSweeper('device captures');
        const failing: Sweeper = { name: 'screenshots', sweep: async () => Promise.reject(new Error('disk gone')) };
        const { instance, logs } = maintenance({ sweepers: [failing, after.sweeper] });
        instance.start();
        await turnOver();

        expect(logs).toEqual(['Sweeping screenshots failed: disk gone']);
        expect(after.calls).toHaveLength(1);
    });

    test('stop aborts the running pass, waits for it and schedules nothing more', async () => {
        const first = heldSweeper();
        const second = heldSweeper('device captures');
        const { instance, timers } = maintenance({ sweepers: [first.sweeper, second.sweeper] });
        instance.start();
        let stopped = false;

        const stopping = instance.stop().then(() => {
            stopped = true;
        });

        expect(first.signals[0]?.aborted).toBe(true);

        await turnOver();

        expect(stopped).toBe(false);

        await first.release();
        await stopping;

        expect(second.calls).toEqual([]);
        expect(timers.waiting).toBe(0);

        instance.start();

        expect(first.calls).toHaveLength(1);
    });
});
