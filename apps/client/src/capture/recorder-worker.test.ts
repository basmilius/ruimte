import { describe, expect, test } from 'bun:test';
import { type CaptureSize, captureFrameSize } from '@/capture/capture-size';
import {
    type Encoding,
    FIRST_FRAME_TIMEOUT_MS,
    type FromWorker,
    fitRect,
    fitsShape,
    type FrameSurface,
    MAX_ENCODE_QUEUE,
    type RecorderPorts,
    serveRecorder,
    type SourceFrame,
    type SurfaceContext,
    tickTimestamp,
    type ToWorker
} from './recorder-worker';
import type { SourcePointer } from './types';

interface FakeFrame extends SourceFrame {
    id: number;
    closed: boolean;
}

interface Snapshot {
    timestamp: number;
    duration: number;
    closed: boolean;
    close(): void;
}

interface Encoded {
    timestamp: number;
    duration: number;
    key: boolean;
}

function sourceFrame(id: number, width = 1920, height = 1080): FakeFrame {
    return {
        id,
        displayWidth: width,
        displayHeight: height,
        closed: false,
        close() {
            this.closed = true;
        }
    };
}

/*
 * A worker with fake ports. The clock only moves when the recording sleeps, so the tick loop runs on
 * microtasks alone; `onTick` is how a test acts at a given frame, such as pressing stop.
 */
function harness(options: { size?: CaptureSize; fps?: number; drawPointer?: boolean; supported?: boolean; cssWidth?: number } = {}) {
    const size = options.size ?? captureFrameSize(960, 540, 2);
    const fps = options.fps ?? 60;
    let time = 1_000;
    const calls: string[] = [];
    const drawn: { frame: number; rect: [number, number, number, number] }[] = [];
    const encoded: Encoded[] = [];
    const posted: FromWorker[] = [];
    const snapshots: Snapshot[] = [];
    const state = { queueAt: (_tick: number) => 0, failure: null as string | null, cancelled: false, finished: false, throwAt: null as number | null };
    // The recording asks the queue once per tick, so the count of questions is the tick.
    let queueQuestions = 0;
    let onTick: (encodedSoFar: number) => void = () => undefined;
    let onPost: (message: FromWorker) => void = () => undefined;

    const context = {
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        lineJoin: 'miter',
        lineCap: 'butt',
        fillRect: (x: number, y: number, width: number, height: number) => calls.push(`fillRect ${x} ${y} ${width} ${height}`),
        save: () => calls.push('save'),
        restore: () => calls.push('restore'),
        translate: (x: number, y: number) => calls.push(`translate ${x} ${y}`),
        scale: (x: number) => calls.push(`scale ${x}`),
        beginPath: () => undefined,
        moveTo: () => undefined,
        lineTo: () => undefined,
        closePath: () => undefined,
        fill: () => undefined,
        stroke: () => undefined,
        arc: () => calls.push('arc')
    } as unknown as SurfaceContext;

    const surface: FrameSurface<Snapshot> = {
        context,
        drawFrame(frame, x, y, width, height) {
            drawn.push({ frame: (frame as FakeFrame).id, rect: [x, y, width, height] });
        },
        snapshot(timestamp, duration) {
            const snapshot: Snapshot = {
                timestamp,
                duration,
                closed: false,
                close() {
                    this.closed = true;
                }
            };

            snapshots.push(snapshot);

            return snapshot;
        }
    };

    const encoding: Encoding<Snapshot> = {
        encode(frame, key) {
            expect(frame.closed).toBe(false);

            if (encoded.length === state.throwAt) {
                throw new Error('Lost the graphics process');
            }

            encoded.push({ timestamp: frame.timestamp, duration: frame.duration, key });
        },
        queueSize: () => state.queueAt(queueQuestions++),
        encodedBytes: () => encoded.length * 1_000,
        failure: () => state.failure,
        finish: async () => {
            state.finished = true;

            return new ArrayBuffer(16);
        },
        cancel: () => {
            state.cancelled = true;
        }
    };

    const ports: RecorderPorts<Snapshot> = {
        clock: {
            now: () => time,
            sleep: async (ms) => {
                time += ms;
                onTick(encoded.length);
            }
        },
        createSurface: (width, height) => {
            expect([width, height]).toEqual([size.width, size.height]);

            return surface;
        },
        openEncoding: async () => (options.supported === false ? null : encoding)
    };

    const handle = serveRecorder(ports, (message) => {
        posted.push(message);
        onPost(message);
    });

    let controller!: ReadableStreamDefaultController<SourceFrame>;

    const frames = new ReadableStream<SourceFrame>({
        start(control) {
            controller = control;
        }
    });

    return {
        size,
        fps,
        calls,
        drawn,
        encoded,
        posted,
        snapshots,
        state,
        controller,
        handle,
        advance(ms: number) {
            time += ms;
        },
        start() {
            handle({ type: 'start', frames, size, cssWidth: options.cssWidth ?? 960, fps, drawPointer: options.drawPointer ?? false });
        },
        onTick(listener: (encodedSoFar: number) => void) {
            onTick = listener;
        },
        onPost(listener: (message: FromWorker) => void) {
            onPost = listener;
        },
        /* Stops once this many frames are in the clip. */
        stopAt(count: number) {
            onTick = (encodedSoFar) => {
                if (encodedSoFar >= count) {
                    handle({ type: 'stop' });
                }
            };
        },
        async ended(): Promise<FromWorker> {
            for (let turn = 0; turn < 200; turn++) {
                const last = posted.at(-1);

                if (last && (last.type === 'done' || last.type === 'failed' || last.type === 'cancelled')) {
                    return last;
                }

                await new Promise((resolve) => setTimeout(resolve, 0));
            }

            throw new Error(`the recording never ended: ${posted.map((message) => message.type).join(', ')}`);
        }
    };
}

describe('fitRect', () => {
    test('fills the box with a source of its own size', () => {
        expect(fitRect(1920, 1080, 1920, 1080)).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
    });

    test('centers a source of another shape between neutral borders', () => {
        expect(fitRect(1000, 500, 1920, 1080)).toEqual({ x: 0, y: 60, width: 1920, height: 960 });
        expect(fitRect(500, 1000, 1920, 1080)).toEqual({ x: 690, y: 0, width: 540, height: 1080 });
    });

    test('scales a larger source down and a smaller one up', () => {
        expect(fitRect(3840, 2160, 1920, 1080)).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
        expect(fitRect(960, 540, 1920, 1080)).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
    });
});

describe('tickTimestamp', () => {
    test('puts tick n at exactly n / fps seconds, with no drift over five minutes', () => {
        for (const fps of [24, 30, 60]) {
            expect(tickTimestamp(fps * 300, fps)).toBe(300_000_000);

            let total = 0;

            for (let tick = 0; tick < fps * 10; tick++) {
                total += tickTimestamp(tick + 1, fps) - tickTimestamp(tick, fps);
            }

            expect(total).toBe(10_000_000);
        }
    });
});

describe('serveRecorder', () => {
    test('encodes fps frames a second with exact timestamps and a key frame every two seconds', async () => {
        const run = harness();
        run.controller.enqueue(sourceFrame(1));
        run.stopAt(150);
        run.start();
        const done = await run.ended();

        expect(done).toMatchObject({ type: 'done', stats: { frames: 150, repeatedFrames: 0, sourceFrames: 1 } });
        expect(run.encoded).toHaveLength(150);

        run.encoded.forEach((frame, tick) => {
            expect(frame.timestamp).toBe(tickTimestamp(tick, 60));
            expect(frame.duration).toBe(tickTimestamp(tick + 1, 60) - tickTimestamp(tick, 60));
        });

        expect(run.encoded.filter((frame) => frame.key).map((frame) => frame.timestamp)).toEqual([0, 2_000_000]);
        expect(run.snapshots.every((snapshot) => snapshot.closed)).toBe(true);
        expect(run.state.finished).toBe(true);
    });

    test('says when the first frame came, before any progress', async () => {
        const run = harness({ fps: 30 });
        run.controller.enqueue(sourceFrame(1));
        run.stopAt(60);
        run.start();
        await run.ended();

        const types = run.posted.map((message) => message.type);
        expect(types[0]).toBe('firstFrame');
        // Four a second: every 8 frames at 30, so 7 in 60 frames.
        expect(types.filter((type) => type === 'progress')).toHaveLength(7);
        expect(run.posted.find((message) => message.type === 'progress')).toEqual({ type: 'progress', frames: 8, bytes: 8_000, repeatedFrames: 0 });
    });

    test('repeats the last frame of a still page without drawing it again', async () => {
        const run = harness();
        run.controller.enqueue(sourceFrame(1));
        run.stopAt(60);
        run.start();
        const done = await run.ended();

        expect(run.drawn).toHaveLength(1);
        expect(done).toMatchObject({ type: 'done', stats: { frames: 60, staleTicks: 59 } });
    });

    test('draws each new frame once and closes the one it replaced', async () => {
        const run = harness();
        const first = sourceFrame(1);
        const second = sourceFrame(2);
        run.controller.enqueue(first);

        run.onTick((encodedSoFar) => {
            if (encodedSoFar === 10 && run.drawn.length === 1) {
                run.controller.enqueue(second);
            }

            if (encodedSoFar >= 30) {
                run.handle({ type: 'stop' });
            }
        });

        run.start();
        await run.ended();

        expect(run.drawn.map((draw) => draw.frame)).toEqual([1, 2]);
        expect(first.closed).toBe(true);
        expect(second.closed).toBe(true);
    });

    test('fits a source that changed size in the fixed frame, between neutral borders', async () => {
        const run = harness();
        run.controller.enqueue(sourceFrame(1, 1000, 500));
        run.stopAt(2);
        run.start();
        await run.ended();

        expect(run.drawn[0]?.rect).toEqual([0, 60, 1920, 960]);
        // Once when the canvas is made, once around the fitted frame.
        expect(run.calls.filter((call) => call === 'fillRect 0 0 1920 1080')).toHaveLength(2);
    });

    test('never opens on a frame from before a cut: one of another shape waits for the first in the shape of the clip', async () => {
        const run = harness();
        // The whole window first, then the view it was cut to.
        const window = sourceFrame(1, 2560, 1600);
        run.controller.enqueue(window);
        run.controller.enqueue(sourceFrame(2));
        run.stopAt(3);
        run.start();
        await run.ended();

        expect(run.drawn.map((draw) => draw.frame)).toEqual([2]);
        expect(run.drawn[0]?.rect).toEqual([0, 0, 1920, 1080]);
        expect(window.closed).toBe(true);
    });

    test('records a source that keeps another shape once it kept it for the grace, between borders', async () => {
        const run = harness();
        const steps: number[] = [];

        run.onPost((message) => {
            if (message.type === 'firstFrame') {
                steps.push(run.encoded.length);
            }
        });

        run.controller.enqueue(sourceFrame(1, 1000, 500));
        run.stopAt(1);
        run.start();
        const done = await run.ended();

        expect(done.type).toBe('done');
        expect(steps).toEqual([0]);
        expect(run.drawn[0]).toEqual({ frame: 1, rect: [0, 60, 1920, 960] });
    });

    test('fitsShape takes rounding to whole pixels and refuses the window before a cut', () => {
        const size = captureFrameSize(961, 541, 1);
        expect(fitsShape(961, 541, size)).toBe(true);
        expect(fitsShape(1922, 1082, size)).toBe(true);
        expect(fitsShape(2560, 1600, size)).toBe(false);
        expect(fitsShape(0, 0, size)).toBe(false);
    });

    test('draws an odd source on its content box and pads the frame', async () => {
        const size = captureFrameSize(961, 541, 1);
        const run = harness({ size, cssWidth: 961 });
        run.controller.enqueue(sourceFrame(1, 961, 541));
        run.stopAt(1);
        run.start();
        await run.ended();

        expect([size.width, size.height]).toEqual([962, 542]);
        expect(run.drawn[0]?.rect).toEqual([0, 0, 961, 541]);
        expect(run.calls.filter((call) => call === 'fillRect 0 0 962 542')).toHaveLength(2);
    });

    test('draws the pointer on the source pixel it points at, at the source scale', async () => {
        const run = harness({ drawPointer: true });
        run.controller.enqueue(sourceFrame(1));
        run.stopAt(1);
        run.start();
        run.handle({ type: 'pointer', pointer: { inside: true, x: 100, y: 50, cursor: 'hand', pressed: false } });
        await run.ended();

        expect(run.calls).toContain('translate 200 100');
        expect(run.calls).toContain('scale 2');
    });

    test('moves the pointer without a new frame, and hides it once it leaves', async () => {
        const run = harness({ drawPointer: true });
        run.controller.enqueue(sourceFrame(1));

        const pointers: SourcePointer[] = [
            { inside: true, x: 10, y: 10, cursor: 'pointer', pressed: false },
            { inside: true, x: 20, y: 10, cursor: 'pointer', pressed: true },
            { inside: false }
        ];

        run.onTick((encodedSoFar) => {
            const next = pointers[encodedSoFar - 1];

            if (next) {
                run.handle({ type: 'pointer', pointer: next });
            } else if (encodedSoFar >= 5) {
                run.handle({ type: 'stop' });
            }
        });

        run.start();
        await run.ended();

        expect(run.drawn).toHaveLength(4);
        expect(run.calls.filter((call) => call.startsWith('translate'))).toEqual(['translate 20 20', 'translate 40 20']);
        expect(run.calls.filter((call) => call === 'arc')).toHaveLength(1);
    });

    test('never draws a pointer the frames already show', async () => {
        const run = harness({ drawPointer: false });
        run.controller.enqueue(sourceFrame(1));
        run.stopAt(3);
        run.start();
        run.handle({ type: 'pointer', pointer: { inside: true, x: 10, y: 10, cursor: 'pointer', pressed: false } });
        await run.ended();
        expect(run.drawn.length).toBeGreaterThan(0);
        expect(run.calls.some((call) => call.startsWith('translate'))).toBe(false);
    });

    test('leaves a tick out while the encoder is behind, keeps time and counts it', async () => {
        const run = harness();
        run.controller.enqueue(sourceFrame(1));
        // Ticks 115 to 124 find the encoder full, around the key frame of tick 120.
        run.state.queueAt = (tick) => (tick >= 115 && tick < 125 ? MAX_ENCODE_QUEUE : 0);
        run.stopAt(140);
        run.start();
        const done = await run.ended();

        expect(done).toMatchObject({ type: 'done', stats: { frames: 150, repeatedFrames: 10 } });
        expect(run.encoded).toHaveLength(140);

        const timestamps = run.encoded.map((frame) => frame.timestamp);
        expect(timestamps).not.toContain(tickTimestamp(120, 60));
        // The key frame that was due goes on the first frame after the encoder caught up.
        expect(run.encoded.filter((frame) => frame.key).map((frame) => frame.timestamp)).toEqual([0, tickTimestamp(125, 60)]);
        expect(run.posted.filter((message) => message.type === 'progress').at(-1)).toMatchObject({ repeatedFrames: 10 });
    });

    test('catches up after a late wake with every tick on its own timestamp', async () => {
        const run = harness();
        run.controller.enqueue(sourceFrame(1));

        run.onTick((encodedSoFar) => {
            if (encodedSoFar === 10) {
                run.advance(100);
            }

            if (encodedSoFar >= 30) {
                run.handle({ type: 'stop' });
            }
        });

        run.start();
        const done = await run.ended();

        expect(run.encoded.map((frame) => frame.timestamp)).toEqual(Array.from({ length: run.encoded.length }, (_, tick) => tickTimestamp(tick, 60)));
        expect(done).toMatchObject({ type: 'done' });
        expect((done as Extract<FromWorker, { type: 'done' }>).stats.lateTicks).toBeGreaterThan(0);
    });

    test('fails with no frames when the source gives none in time', async () => {
        const run = harness();
        run.start();
        const failed = await run.ended();

        expect(failed).toMatchObject({ type: 'failed', problem: 'no-frames' });
        expect(run.posted.some((message) => message.type === 'firstFrame')).toBe(false);
        expect(run.state.cancelled).toBe(true);
        expect(FIRST_FRAME_TIMEOUT_MS).toBe(5_000);
    });

    test('fails as unsupported without an H.264 encoder for the size', async () => {
        const run = harness({ supported: false });
        run.controller.enqueue(sourceFrame(1));
        run.start();
        expect(await run.ended()).toMatchObject({ type: 'failed', problem: 'unsupported' });
    });

    test('fails when the encoder fails, and writes nothing', async () => {
        const run = harness();
        run.controller.enqueue(sourceFrame(1));

        run.onTick((encodedSoFar) => {
            if (encodedSoFar === 20) {
                run.state.failure = 'Encoding error';
            }
        });

        run.start();
        expect(await run.ended()).toEqual({ type: 'failed', problem: 'encoder-failed', message: 'Encoding error' });
        expect(run.state.cancelled).toBe(true);
        expect(run.state.finished).toBe(false);
    });

    test('says when the source ended, and still writes what it recorded', async () => {
        const run = harness();
        run.controller.enqueue(sourceFrame(1));

        run.onTick((encodedSoFar) => {
            if (encodedSoFar === 30) {
                run.controller.close();
            }
        });

        run.onPost((message) => {
            if (message.type === 'sourceEnded') {
                run.handle({ type: 'stop' });
            }
        });

        run.start();
        const done = await run.ended();

        expect(run.posted.map((message) => message.type)).toContain('sourceEnded');
        expect(done.type).toBe('done');
    });

    test('says a source ended only after its first frame, also when it gave just that one', async () => {
        const run = harness();
        run.controller.enqueue(sourceFrame(1));
        run.controller.close();

        run.onPost((message) => {
            if (message.type === 'sourceEnded') {
                run.handle({ type: 'stop' });
            }
        });

        run.start();

        expect((await run.ended()).type).toBe('done');
        expect(run.posted.map((message) => message.type).slice(0, 2)).toEqual(['firstFrame', 'sourceEnded']);
    });

    test('fails with a last word when drawing, taking or encoding a frame throws', async () => {
        const run = harness();
        run.controller.enqueue(sourceFrame(1));
        run.state.throwAt = 3;
        run.start();

        expect(await run.ended()).toEqual({ type: 'failed', problem: 'encoder-failed', message: 'Lost the graphics process' });
        expect(run.state.cancelled).toBe(true);
    });

    test('a cancel ends without a file', async () => {
        const run = harness();
        run.controller.enqueue(sourceFrame(1));

        run.onTick((encodedSoFar) => {
            if (encodedSoFar >= 20) {
                run.handle({ type: 'cancel' });
            }
        });

        run.start();
        expect(await run.ended()).toEqual({ type: 'cancelled' });
        expect(run.state.finished).toBe(false);
        expect(run.state.cancelled).toBe(true);
    });

    test('a stop before the first frame ends without a file', async () => {
        const run = harness();
        run.start();
        run.handle({ type: 'cancel' });
        expect(await run.ended()).toEqual({ type: 'cancelled' });
    });

    test('takes one recording per worker', async () => {
        const run = harness();
        run.controller.enqueue(sourceFrame(1));
        run.stopAt(10);
        run.start();
        run.handle({ type: 'start', frames: new ReadableStream(), size: run.size, cssWidth: 960, fps: 60, drawPointer: false } satisfies ToWorker);
        await run.ended();
        expect(run.posted.filter((message) => message.type === 'firstFrame')).toHaveLength(1);
    });
});
