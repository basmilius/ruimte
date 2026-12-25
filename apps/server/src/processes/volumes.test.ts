import { describe, expect, test } from 'bun:test';
import { dirname, join } from 'node:path';
import { readVolume, VOLUME_MEMORY_MS, VOLUME_THRESHOLDS, VolumeWatch, type VolumeReading } from './volumes.ts';

const GB = 1024 ** 3;
const HOME = '/home/.ruimte';
const PROJECT = '/work/atlas';
const { lowBytes } = VOLUME_THRESHOLDS;

function reading(free: number, device = '1', total = 1000 * GB): VolumeReading {
    return { device, free, total };
}

function watching(readings: Record<string, VolumeReading | null | Promise<VolumeReading>>) {
    let changes = 0;
    const watch = new VolumeWatch({
        folders: async () => Object.keys(readings),
        read: async (folder) => readings[folder] ?? null,
        onChange: () => {
            changes += 1;
        }
    });

    return { watch, readings, changes: () => changes, since: () => watch.alerts().map((alert) => alert.since) };
}

test('two folders on one volume read as the same device, and a missing folder as nothing', async () => {
    const here = await readVolume(import.meta.dir);
    expect(here?.total).toBeGreaterThan(0);
    expect((await readVolume(dirname(import.meta.dir)))?.device).toBe(here!.device);
    expect(await readVolume(join(import.meta.dir, 'missing'))).toBeNull();
});

describe('a volume that fills up', () => {
    test('warns once, and again only after it recovered well above the line', async () => {
        const { watch, readings, since } = watching({ [HOME]: reading(lowBytes) });
        await watch.check(1);
        expect(watch.alerts()).toEqual([]);

        readings[HOME] = reading(lowBytes - 1);
        await watch.check(2);
        readings[HOME] = reading(1.2 * lowBytes);
        await watch.check(3);
        expect(watch.alerts()).toEqual([{ id: 'volume:1', folder: HOME, free: 1.2 * lowBytes, total: 1000 * GB, since: 2 }]);

        readings[HOME] = reading(lowBytes * VOLUME_THRESHOLDS.recovery);
        await watch.check(4);
        expect(since()).toEqual([]);

        readings[HOME] = reading(lowBytes - 1);
        await watch.check(5);
        expect(since()).toEqual([5]);
    });

    test('stays quiet once dismissed, until it recovered and got low again', async () => {
        const { watch, readings, changes, since } = watching({ [HOME]: reading(GB) });
        await watch.check(1);
        watch.dismiss('volume:1');
        readings[HOME] = reading(GB / 2);
        await watch.check(2);
        expect(since()).toEqual([]);
        expect(changes()).toBe(2);

        readings[HOME] = reading(100 * GB);
        await watch.check(3);
        readings[HOME] = reading(GB);
        await watch.check(4);
        expect(since()).toEqual([4]);
    });

    test('is not told again for every reading, only when the free space moved', async () => {
        const { watch, readings, changes } = watching({ [HOME]: reading(GB) });

        for (let at = 1; at <= 30; at += 1) {
            readings[HOME] = reading(GB - at);
            await watch.check(at);
        }

        expect(changes()).toBe(1);

        readings[HOME] = reading(GB / 2);
        await watch.check(31);
        expect(changes()).toBe(2);
        expect(watch.alerts()[0]?.free).toBe(GB / 2);
    });

    test('is judged by its share when it is small', async () => {
        const { watch, readings } = watching({ [HOME]: reading(2 * GB, '1', 20 * GB) });
        await watch.check(1);
        expect(watch.alerts()).toEqual([]);

        readings[HOME] = reading(0.9 * GB, '1', 20 * GB);
        await watch.check(2);
        expect(watch.alerts()).toHaveLength(1);
    });
});

describe('the volumes of the home and the projects', () => {
    test('count once per volume, under the first folder on it', async () => {
        const { watch } = watching({ [HOME]: reading(GB), [PROJECT]: reading(GB), '/disk/site': reading(GB, '2') });
        await watch.check(1);
        expect(watch.alerts().map((alert) => alert.folder)).toEqual([HOME, '/disk/site']);
    });

    test('raise nothing when they cannot be read, and a warning goes with its volume', async () => {
        const { watch, readings } = watching({ [HOME]: null, [PROJECT]: reading(GB, '2') });
        await watch.check(1);
        expect(watch.alerts().map((alert) => alert.folder)).toEqual([PROJECT]);

        delete readings[PROJECT];
        await watch.check(2);
        expect(watch.alerts()).toEqual([]);
    });

    test('stay dismissed while they are out of sight for a while, but are not remembered forever', async () => {
        const { watch, readings, since } = watching({ [HOME]: reading(100 * GB, '2'), [PROJECT]: reading(GB) });
        await watch.check(1);
        watch.dismiss('volume:1');

        // A share that cannot be read for a moment, and a project that is closed and opened again.
        readings[PROJECT] = null;
        await watch.check(2);
        readings[PROJECT] = reading(GB);
        await watch.check(3);
        delete readings[PROJECT];
        await watch.check(4);
        readings[PROJECT] = reading(GB);
        await watch.check(3 + VOLUME_MEMORY_MS);
        expect(since()).toEqual([]);

        delete readings[PROJECT];
        await watch.check(4 + 2 * VOLUME_MEMORY_MS);
        readings[PROJECT] = reading(GB);
        await watch.check(5 + 2 * VOLUME_MEMORY_MS);
        expect(since()).toEqual([5 + 2 * VOLUME_MEMORY_MS]);
    });

    test('keep the start of a warning that comes back into sight', async () => {
        const { watch, readings, since } = watching({ [PROJECT]: reading(GB) });
        await watch.check(1);
        readings[PROJECT] = null;
        await watch.check(2);
        expect(since()).toEqual([]);
        readings[PROJECT] = reading(GB);
        await watch.check(3);
        expect(since()).toEqual([1]);
    });

    test('do not wait for one that hangs', async () => {
        const { promise, resolve } = Promise.withResolvers<VolumeReading>();
        const { watch, readings } = watching({ [HOME]: reading(GB), '/share/site': promise });
        const hanging = watch.check(1);
        await watch.check(2);
        readings[HOME] = reading(2 * GB);
        await watch.check(3);
        expect(watch.alerts()).toMatchObject([{ folder: HOME, free: 2 * GB, since: 1 }]);

        resolve(reading(100 * GB, '2'));
        await hanging;
        expect(watch.alerts()).toHaveLength(1);
    });
});
