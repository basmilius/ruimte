import { describe, expect, spyOn, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LiveStreamFrame } from '@ruimte/contracts';
import { LiveStreamHub } from '../streams/live-stream.ts';
import { settle } from '../testing/settle.ts';
import { capturePhysicalFrame, PhysicalScreenshotSource, type PhysicalCaptureState } from './physical-screenshot-source.ts';

function frame(sequence: number, byte = 0xff): LiveStreamFrame {
    return { sequence, width: 1320, height: 2868, data: new Uint8Array([0xff, 0xd8, byte]) };
}

describe('PhysicalScreenshotSource', () => {
    test('publishes immediately, keeps refreshing and stops cleanly', async () => {
        const calls: number[] = [];
        const pauses: (() => void)[] = [];
        const source = new PhysicalScreenshotSource(
            'physical-1',
            async (_deviceId, sequence) => {
                calls.push(sequence);
                return frame(sequence, sequence);
            },
            (_ms, signal) =>
                new Promise((resolve) => {
                    pauses.push(resolve);
                    signal.addEventListener('abort', () => resolve(), { once: true });
                })
        );
        const frames: LiveStreamFrame[] = [];

        await source.start((next) => frames.push(next));
        expect(frames).toEqual([frame(0, 0)]);

        await settle();
        pauses.shift()?.();
        await settle();
        expect(frames.map((next) => next.sequence)).toEqual([0, 1]);

        await source.stop();
        pauses.shift()?.();
        await settle();

        expect(frames).toHaveLength(2);
        expect(calls).toEqual([0, 1]);
    });

    test('says once why the captures fail, for as long as they keep failing, and goes on with the next that works', async () => {
        const warn = spyOn(console, 'warn').mockImplementation(() => undefined);
        const outcomes: Array<LiveStreamFrame | string> = [frame(0), 'unplugged', 'unplugged', frame(1), 'locked'];
        const finished = Promise.withResolvers<void>();
        const source = new PhysicalScreenshotSource(
            'physical-1',
            async () => {
                const outcome = outcomes.shift()!;

                if (typeof outcome === 'string') {
                    throw new Error(outcome);
                }

                return outcome;
            },
            (_ms, signal) => {
                if (outcomes.length > 0) {
                    return Promise.resolve();
                }

                finished.resolve();

                return new Promise((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
            }
        );
        const frames: LiveStreamFrame[] = [];

        try {
            await source.start((next) => frames.push(next));
            await finished.promise;
            await source.stop();

            expect(frames).toEqual([frame(0), frame(1)]);
            expect(warn.mock.calls.map((call) => call[1])).toEqual([expect.stringContaining('unplugged'), expect.stringContaining('locked')]);
        } finally {
            warn.mockRestore();
        }
    });

    test('skips JPEG conversion and frame emission when captured PNG bytes are unchanged, and delivers the cached frame to new subscribers', async () => {
        const screens: Array<{ width: number; height: number; png: Uint8Array; jpeg: Uint8Array }> = [
            { width: 1320, height: 2868, png: new Uint8Array([1, 2, 3, 4]), jpeg: new Uint8Array([0xff, 0xd8, 1]) },
            { width: 1320, height: 2868, png: new Uint8Array([1, 2, 3, 4]), jpeg: new Uint8Array([0xff, 0xd8, 1]) },
            { width: 1320, height: 2868, png: new Uint8Array([1, 2, 3, 4]), jpeg: new Uint8Array([0xff, 0xd8, 1]) },
            { width: 1320, height: 2868, png: new Uint8Array([5, 6, 7, 8]), jpeg: new Uint8Array([0xff, 0xd8, 2]) }
        ];
        let captures = 0;
        let conversions = 0;
        const pauses: (() => void)[] = [];
        const pauseWaiters: Array<(resume: () => void) => void> = [];
        const waitForPause = (): Promise<() => void> => {
            const resume = pauses.shift();

            if (resume !== undefined) {
                return Promise.resolve(resume);
            }

            return new Promise((resolve) => {
                pauseWaiters.push(resolve);
            });
        };
        const source = new PhysicalScreenshotSource(
            'physical-1',
            (deviceId, sequence, directory, signal, state) => {
                const screen = screens[captures] ?? screens.at(-1)!;
                captures += 1;

                return capturePhysicalFrame(deviceId, sequence, directory, signal, state, {
                    async capturePng(_id, png) {
                        await Bun.write(png, screen.png);
                        return { width: screen.width, height: screen.height };
                    },
                    async convertToJpeg(_png, jpeg) {
                        conversions += 1;
                        await Bun.write(jpeg, screen.jpeg);
                    }
                });
            },
            (_ms, signal) =>
                new Promise((resolve) => {
                    const waiter = pauseWaiters.shift();

                    if (waiter !== undefined) {
                        waiter(resolve);
                    } else {
                        pauses.push(resolve);
                    }

                    signal.addEventListener('abort', () => resolve(), { once: true });
                })
        );

        const hub = new LiveStreamHub();
        hub.register('device:physical-1', source);

        const firstViewer: LiveStreamFrame[] = [];
        const offFirst = await hub.subscribe('device:physical-1', (next) => firstViewer.push(next));

        expect(captures).toBe(1);
        expect(conversions).toBe(1);
        expect(firstViewer.map((item) => item.sequence)).toEqual([0]);

        // Two static ticks capture PNGs but skip sips conversion and emit 0 wire bytes.
        (await waitForPause())();
        (await waitForPause())();
        const thirdPause = await waitForPause();

        expect(captures).toBe(3);
        expect(conversions).toBe(1);
        expect(firstViewer.map((item) => item.sequence)).toEqual([0]);

        // A new viewer joining while the screen is static still receives the latest cached frame immediately.
        const secondViewer: LiveStreamFrame[] = [];
        const offSecond = await hub.subscribe('device:physical-1', (next) => secondViewer.push(next));
        expect(secondViewer.map((item) => item.sequence)).toEqual([0]);

        // Once the screen changes, sips runs and both viewers receive frame 1.
        thirdPause();
        await waitForPause();

        expect(captures).toBe(4);
        expect(conversions).toBe(2);
        expect(firstViewer.map((item) => item.sequence)).toEqual([0, 1]);
        expect(secondViewer.map((item) => item.sequence)).toEqual([0, 1]);

        offFirst();
        offSecond();
        await Bun.sleep(0);
    });

    test('retries conversion after a sips failure instead of caching an unconverted PNG', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'ruimte-physical-retry-'));
        const state: PhysicalCaptureState = { lastPng: null };
        let conversions = 0;

        try {
            const ops = {
                async capturePng(_id: string, png: string) {
                    await Bun.write(png, new Uint8Array([9, 8, 7]));
                    return { width: 100, height: 200 };
                },
                async convertToJpeg(_png: string, jpeg: string) {
                    conversions += 1;

                    if (conversions === 1) {
                        throw new Error('sips failed');
                    }

                    await Bun.write(jpeg, new Uint8Array([0xff, 0xd8, 0x09]));
                }
            };

            const controller = new AbortController();
            await expect(capturePhysicalFrame('physical-1', 0, directory, controller.signal, state, ops)).rejects.toThrow('sips failed');
            expect(state.lastPng).toBeNull();

            const retried = await capturePhysicalFrame('physical-1', 0, directory, controller.signal, state, ops);
            expect(retried).toEqual({ sequence: 0, width: 100, height: 200, data: new Uint8Array([0xff, 0xd8, 0x09]) });
            expect(conversions).toBe(2);

            const skipped = await capturePhysicalFrame('physical-1', 1, directory, controller.signal, state, ops);
            expect(skipped).toBeNull();
            expect(conversions).toBe(2);
        } finally {
            await rm(directory, { recursive: true, force: true });
        }
    });
});
