import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import type { DesktopBridge } from '@ruimte/desktop-bridge';
import { captureFrameSize } from '@/canvas-model/capture-size';
import { type FakeFiles, fakeFiles } from '../../testing/fake-capture-files';
import { CAPTURE_PIECE_BYTES } from './capture-output';
import { CaptureError, MAX_DURATION_MS, MEMORY_FINISH_BYTES, MEMORY_WARNING_BYTES, Recorder, type RecorderWorkerLink, TIME_WARNING_MS } from './recorder';
import type { FromWorker, ToWorker } from './recorder-worker';
import type { CaptureAim, FinishedCapture, OpenedSource, RecordingSettings, SourceEndReason, SourcePointer } from './types';

const AIM: CaptureAim = { kind: 'view', viewId: 'view-1' };
const SETTINGS: RecordingSettings = { fps: 60, pointer: true, scale: 'screen', copyAfter: true };
// 17 December 2026, 14:03:22 local time.
const START = new Date(2026, 11, 17, 14, 3, 22).getTime();

class FakeWorker implements RecorderWorkerLink {
    readonly received: ToWorker[] = [];
    transferred: Transferable[] = [];
    terminated = false;
    private listener: ((message: FromWorker) => void) | null = null;

    post(message: ToWorker, transfer: Transferable[]): void {
        this.received.push(message);
        this.transferred.push(...transfer);
    }

    listen(listener: (message: FromWorker) => void): void {
        this.listener = listener;
    }

    terminate(): void {
        this.terminated = true;
    }

    send(message: FromWorker): void {
        this.listener?.(message);
    }

    types(): string[] {
        return this.received.map((message) => message.type);
    }

    done(bytes = 10): void {
        this.send({
            type: 'done',
            file: new Uint8Array(bytes).fill(7).buffer,
            stats: { frames: 600, repeatedFrames: 0, sourceFrames: 1200, staleTicks: 0, lateTicks: 0 }
        });
    }
}

interface FakeSource {
    opened: OpenedSource;
    closed: number;
    pointerListeners: Set<(pointer: SourcePointer) => void>;
    endListeners: Set<(reason: SourceEndReason) => void>;

    /* What a source does when its target went away by itself: tells why, then its tracks end. */
    end(reason: SourceEndReason): void;
}

function fakeSource(options: { pointerInFrames?: boolean; tracks?: number } = {}): FakeSource {
    const source: FakeSource = {
        closed: 0,
        pointerListeners: new Set(),
        endListeners: new Set(),
        end: (reason) => {
            for (const listener of [...source.endListeners]) {
                listener(reason);
            }
        },
        opened: {
            stream: { getVideoTracks: () => Array.from({ length: options.tracks ?? 1 }, () => ({ kind: 'video' })) } as unknown as MediaStream,
            cssWidth: 960,
            cssHeight: 540,
            pointerInFrames: options.pointerInFrames ?? false,
            onPointer: (listener) => {
                source.pointerListeners.add(listener);

                return () => source.pointerListeners.delete(listener);
            },
            onEnded: (listener) => {
                source.endListeners.add(listener);

                return () => source.endListeners.delete(listener);
            },
            close: () => {
                source.closed++;
            }
        }
    };

    return source;
}

async function settle(): Promise<void> {
    for (let turn = 0; turn < 5; turn++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
}

function setup(options: { files?: FakeFiles | null; copyFiles?: (paths: string[]) => Promise<boolean>; framesFail?: boolean } = {}) {
    const workers: FakeWorker[] = [];
    const files = options.files === undefined ? fakeFiles() : options.files;
    const copied: string[][] = [];
    const host = new EventTarget();
    let now = START;

    const bridge = {
        captureFiles: files ?? undefined,
        copyFiles:
            options.copyFiles ??
            (async (paths: string[]) => {
                copied.push(paths);

                return true;
            })
    } as unknown as DesktopBridge;

    const recorder = new Recorder({
        createWorker: () => {
            const worker = new FakeWorker();
            workers.push(worker);

            return worker;
        },
        framesOf: () => {
            if (options.framesFail) {
                throw new Error('No MediaStreamTrackProcessor');
            }

            return new ReadableStream();
        },
        bridge: () => bridge,
        pixelRatio: () => 2,
        now: () => now,
        host
    });

    const finished: FinishedCapture[] = [];
    recorder.onFinished((capture) => finished.push(capture));
    let changes = 0;
    recorder.subscribe(() => changes++);

    return {
        recorder,
        workers,
        files,
        copied,
        finished,
        host,
        changes: () => changes,
        worker: () => workers.at(-1)!,
        advance: (ms: number) => {
            now += ms;
        },
        /* Whether closing the window is held back now. */
        unloadHeld: () => {
            const event = new Event('beforeunload', { cancelable: true });
            host.dispatchEvent(event);

            return event.defaultPrevented;
        },
        /* Starts with a source that opens at once and a first frame, so the recording runs. */
        async recording(source = fakeSource(), settings = SETTINGS): Promise<FakeSource> {
            const starting = recorder.start(AIM, 'Canvas', async () => source.opened, settings);
            await settle();
            now += 250;
            workers.at(-1)!.send({ type: 'firstFrame' });
            await starting;

            return source;
        }
    };
}

let warn: ReturnType<typeof spyOn>;

beforeEach(() => {
    warn = spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
    warn.mockRestore();
});

describe('Recorder start', () => {
    test('reserves the session before the source opens, then records from the first frame', async () => {
        const run = setup();
        const source = fakeSource();
        let signal: AbortSignal | null = null;
        let open!: (opened: OpenedSource) => void;

        const starting = run.recorder.start(
            AIM,
            'Canvas',
            (given) => {
                signal = given;

                return new Promise((resolve) => {
                    open = resolve;
                });
            },
            SETTINGS
        );

        expect(run.recorder.current()).toMatchObject({ phase: 'starting', aim: AIM, label: 'Canvas', startedAt: null, size: null, fps: 60 });
        expect(signal).not.toBeNull();
        expect(run.workers).toHaveLength(0);

        open(source.opened);
        await settle();
        const size = captureFrameSize(960, 540, 2);
        expect(run.recorder.current()).toMatchObject({ phase: 'starting', size });
        expect(run.worker().received[0]).toMatchObject({ type: 'start', size, cssWidth: 960, fps: 60, drawPointer: true });
        expect(run.worker().transferred).toHaveLength(1);

        let started = false;

        void starting.then(() => {
            started = true;
        });

        await settle();
        expect(started).toBe(false);

        run.advance(400);
        run.worker().send({ type: 'firstFrame' });
        await starting;
        expect(run.recorder.current()).toMatchObject({ phase: 'recording', startedAt: START + 400 });
    });

    test('records one pixel per CSS pixel with the standard scale', async () => {
        const run = setup();
        await run.recording(fakeSource(), { ...SETTINGS, scale: 'standard', fps: 30 });
        expect(run.worker().received[0]).toMatchObject({ type: 'start', size: captureFrameSize(960, 540, 1), fps: 30 });
        expect(run.recorder.current()?.fps).toBe(30);
    });

    test('takes at most one recording per window', async () => {
        const run = setup();
        const pending = run.recorder.start(AIM, 'Canvas', () => new Promise(() => undefined), SETTINGS);
        await expect(run.recorder.start(AIM, 'Other', async () => fakeSource().opened, SETTINGS)).rejects.toMatchObject({ problem: 'busy' });

        run.recorder.discard();
        await pending;

        await run.recording();
        await expect(run.recorder.start(AIM, 'Other', async () => fakeSource().opened, SETTINGS)).rejects.toBeInstanceOf(CaptureError);
    });

    test('a stop while the source opens ends the start and closes the late source', async () => {
        const run = setup();
        const source = fakeSource();
        let signal!: AbortSignal;
        let open!: (opened: OpenedSource) => void;

        const starting = run.recorder.start(
            AIM,
            'Canvas',
            (given) => {
                signal = given;

                return new Promise((resolve) => {
                    open = resolve;
                });
            },
            SETTINGS
        );

        expect(await run.recorder.stop()).toBeNull();
        expect(signal.aborted).toBe(true);
        expect(run.recorder.current()).toBeNull();

        await starting;

        open(source.opened);
        await settle();
        expect(source.closed).toBe(1);
        expect(run.workers).toHaveLength(0);
        expect(run.recorder.current()).toBeNull();
    });

    test('a source that rejects after the stop is not an error', async () => {
        const run = setup();

        const starting = run.recorder.start(
            AIM,
            'Canvas',
            (signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))),
            SETTINGS
        );

        await run.recorder.stop();
        await expect(starting).resolves.toBeUndefined();
    });

    test('a stop before the first frame cancels the worker and closes the source', async () => {
        const run = setup();
        const source = fakeSource();
        const starting = run.recorder.start(AIM, 'Canvas', async () => source.opened, SETTINGS);
        await settle();

        expect(await run.recorder.stop()).toBeNull();

        await starting;
        expect(run.worker().types()).toEqual(['start', 'cancel']);
        expect(run.worker().terminated).toBe(true);
        expect(source.closed).toBe(1);

        // Late words of that worker change nothing.
        run.worker().send({ type: 'firstFrame' });
        run.worker().done();
        expect(run.recorder.current()).toBeNull();
        expect(run.finished).toEqual([]);
    });

    test('a source that fails to open fails the start and frees the window', async () => {
        const run = setup();

        await expect(run.recorder.start(AIM, 'Canvas', async () => Promise.reject(new Error('Timeout starting video source')), SETTINGS)).rejects.toThrow(
            'Timeout starting video source'
        );
        expect(run.recorder.current()).toBeNull();
        expect(run.unloadHeld()).toBe(false);

        await run.recording();
        expect(run.recorder.current()?.phase).toBe('recording');
    });

    test('a source without frames fails the start with no-frames and is closed', async () => {
        const run = setup();
        const source = fakeSource();
        const starting = run.recorder.start(AIM, 'Canvas', async () => source.opened, SETTINGS);
        await settle();
        run.worker().send({ type: 'failed', problem: 'no-frames', message: 'The source gave no frame' });

        await expect(starting).rejects.toMatchObject({ problem: 'no-frames' });
        expect(source.closed).toBe(1);
        expect(run.worker().terminated).toBe(true);
        expect(run.recorder.current()).toBeNull();
    });

    test('a stream without a video track fails with no-video', async () => {
        const run = setup();
        const source = fakeSource({ tracks: 0 });
        await expect(run.recorder.start(AIM, 'Canvas', async () => source.opened, SETTINGS)).rejects.toMatchObject({ problem: 'no-video' });
        expect(source.closed).toBe(1);
    });

    test('a window that cannot read frames fails as unsupported', async () => {
        const run = setup({ framesFail: true });
        await expect(run.recorder.start(AIM, 'Canvas', async () => fakeSource().opened, SETTINGS)).rejects.toMatchObject({ problem: 'unsupported' });
        expect(run.recorder.current()).toBeNull();
    });

    test('a window without an H.264 encoder fails as unsupported', async () => {
        const run = setup();
        const starting = run.recorder.start(AIM, 'Canvas', async () => fakeSource().opened, SETTINGS);
        await settle();
        run.worker().send({ type: 'failed', problem: 'unsupported', message: 'No H.264 encoder' });
        await expect(starting).rejects.toMatchObject({ problem: 'unsupported', message: 'No H.264 encoder' });
    });
});

describe('Recorder pointer', () => {
    test('sends the pointer to the worker while recording and stops at the stop', async () => {
        const run = setup();
        const source = await run.recording();
        expect(source.pointerListeners.size).toBe(1);

        for (const listener of source.pointerListeners) {
            listener({ inside: true, x: 5, y: 6, cursor: 'hand', pressed: false });
        }

        expect(run.worker().received.at(-1)).toEqual({ type: 'pointer', pointer: { inside: true, x: 5, y: 6, cursor: 'hand', pressed: false } });

        void run.recorder.stop();
        expect(source.pointerListeners.size).toBe(0);
    });

    test('never asks for a second pointer when the frames show one', async () => {
        const run = setup();
        const source = await run.recording(fakeSource({ pointerInFrames: true }));
        expect(run.worker().received[0]).toMatchObject({ drawPointer: false });
        expect(source.pointerListeners.size).toBe(0);
    });

    test('draws no pointer when the setting is off', async () => {
        const run = setup();
        const source = await run.recording(fakeSource(), { ...SETTINGS, pointer: false });
        expect(run.worker().received[0]).toMatchObject({ drawPointer: false });
        expect(source.pointerListeners.size).toBe(0);
    });
});

describe('Recorder stop and save', () => {
    test('ends the clip at the stop, writes it in pieces into Downloads and copies it', async () => {
        const run = setup();
        const source = await run.recording();
        const stopping = run.recorder.stop();

        expect(run.recorder.current()?.phase).toBe('saving');
        expect(run.worker().types()).toEqual(['start', 'stop']);
        expect(source.closed).toBe(1);

        run.worker().done(CAPTURE_PIECE_BYTES * 2 + 5);
        const saved = await stopping;

        const name = 'Canvas 2026-12-17 at 14.03.22.mp4';
        expect(saved).toEqual({ path: `/Users/person/Downloads/${name}`, copied: true });
        expect(run.files?.begun).toEqual([{ name, mime: 'video/mp4' }]);
        expect(run.files?.pieces).toEqual([CAPTURE_PIECE_BYTES, CAPTURE_PIECE_BYTES, 5]);
        expect(run.copied).toEqual([[`/Users/person/Downloads/${name}`]]);
        expect(run.worker().terminated).toBe(true);
        expect(run.recorder.current()).toBeNull();
        expect(run.finished).toEqual([{ label: 'Canvas', saved, problem: null, repeatedFrames: 0 }]);
    });

    test('a second stop while saving waits for the same save', async () => {
        const run = setup();
        await run.recording();
        const first = run.recorder.stop();
        const second = run.recorder.stop();
        run.worker().done();
        expect(await second).toEqual(await first);
        expect(run.files?.begun).toHaveLength(1);
    });

    test('says copied only once the shell confirms it', async () => {
        const run = setup({ copyFiles: async () => false });
        await run.recording();
        const stopping = run.recorder.stop();
        run.worker().done();
        expect(await stopping).toMatchObject({ copied: false });
    });

    test('a copy that fails still leaves the saved file', async () => {
        const run = setup({ copyFiles: async () => Promise.reject(new Error('No pasteboard')) });
        await run.recording();
        const stopping = run.recorder.stop();
        run.worker().done();
        expect(await stopping).toMatchObject({ path: expect.stringContaining('Canvas'), copied: false });
    });

    test('does not copy when the person turned it off', async () => {
        const run = setup();
        await run.recording(fakeSource(), { ...SETTINGS, copyAfter: false });
        const stopping = run.recorder.stop();
        run.worker().done();
        expect(await stopping).toMatchObject({ copied: false });
        expect(run.copied).toEqual([]);
    });

    test('holds a recording whose write failed until it is saved again', async () => {
        const files = fakeFiles({ failWrite: 0 });
        const run = setup({ files });
        await run.recording();
        const stopping = run.recorder.stop();
        run.worker().done(100);

        expect(await stopping).toBeNull();
        expect(run.recorder.current()).toMatchObject({ phase: 'unsaved', problem: 'save-failed' });
        expect(files.aborted).toEqual(['write-1']);
        expect(run.unloadHeld()).toBe(true);
        expect(run.finished).toEqual([]);

        // A new recording does not replace it.
        await expect(run.recorder.start(AIM, 'Other', async () => fakeSource().opened, SETTINGS)).rejects.toMatchObject({ problem: 'busy' });
        expect(await run.recorder.stop()).toBeNull();
        expect(run.recorder.current()?.phase).toBe('unsaved');

        const retried = await run.recorder.retrySave();
        expect(retried).toEqual({ path: '/Users/person/Downloads/Canvas 2026-12-17 at 14.03.22.mp4', copied: true });
        expect(files.written()).toEqual(new Uint8Array(100).fill(7));
        expect(run.recorder.current()).toBeNull();
        expect(run.unloadHeld()).toBe(false);
        expect(run.finished).toHaveLength(1);
    });

    test('a held recording can be discarded on purpose', async () => {
        const run = setup({ files: fakeFiles({ failBegin: true }) });
        await run.recording();
        const stopping = run.recorder.stop();
        run.worker().done();
        await stopping;
        expect(run.recorder.current()?.phase).toBe('unsaved');

        run.recorder.discard();
        expect(run.recorder.current()).toBeNull();
        expect(await run.recorder.retrySave()).toBeNull();
        expect(run.finished).toEqual([]);
    });

    test('a desktop without captureFiles holds the recording instead of losing it', async () => {
        const run = setup({ files: null });
        await run.recording();
        const stopping = run.recorder.stop();
        run.worker().done();
        expect(await stopping).toBeNull();
        expect(run.recorder.current()).toMatchObject({ phase: 'unsaved', problem: 'save-failed' });
    });

    test('a discard while the file is written stops the write and leaves nothing', async () => {
        const files = fakeFiles();
        const write = files.write;
        let release!: () => void;

        files.write = async (id, bytes) => {
            await new Promise<void>((resolve) => {
                release = resolve;
            });

            await write(id, bytes);
        };

        const run = setup({ files });
        await run.recording();
        const stopping = run.recorder.stop();
        run.worker().done(CAPTURE_PIECE_BYTES * 3);
        await settle();

        run.recorder.discard();
        release();
        expect(await stopping).toBeNull();
        expect(files.aborted).toEqual(['write-1']);
        expect(files.ended).toEqual([]);
        expect(run.recorder.current()).toBeNull();
    });

    test('a discard while waiting for the file ends the stop', async () => {
        const run = setup();
        const source = await run.recording();
        const stopping = run.recorder.stop();
        run.recorder.discard();
        expect(await stopping).toBeNull();
        expect(run.worker().types()).toEqual(['start', 'stop', 'cancel']);
        expect(source.closed).toBe(1);

        // The file the worker still sends is dropped.
        run.worker().done();
        await settle();
        expect(run.files?.begun).toEqual([]);
    });

    test('an encoder that fails mid-recording loses the clip and says why', async () => {
        const run = setup();
        const source = await run.recording();
        run.worker().send({ type: 'failed', problem: 'encoder-failed', message: 'Encoding error' });

        expect(run.recorder.current()).toBeNull();
        expect(source.closed).toBe(1);
        expect(run.worker().terminated).toBe(true);
        expect(run.finished).toEqual([{ label: 'Canvas', saved: null, problem: 'encoder-failed', repeatedFrames: 0 }]);
    });

    test('an encoder that fails at the stop loses the clip and says why', async () => {
        const run = setup();
        await run.recording();
        const stopping = run.recorder.stop();
        run.worker().send({ type: 'failed', problem: 'encoder-failed', message: 'Flush failed' });
        expect(await stopping).toBeNull();
        expect(run.finished).toEqual([{ label: 'Canvas', saved: null, problem: 'encoder-failed', repeatedFrames: 0 }]);
    });
});

describe('Recorder limits', () => {
    function progress(run: ReturnType<typeof setup>, seconds: number, bytes = 0, repeatedFrames = 0): void {
        run.worker().send({ type: 'progress', frames: seconds * 60, bytes, repeatedFrames });
    }

    test('warns before the time limit and ends the recording at it', async () => {
        const run = setup();
        await run.recording();
        progress(run, 60);
        expect(run.recorder.current()?.warning).toBeNull();

        progress(run, (MAX_DURATION_MS - TIME_WARNING_MS) / 1000);
        expect(run.recorder.current()).toMatchObject({ phase: 'recording', warning: 'near-limit' });

        progress(run, MAX_DURATION_MS / 1000);
        expect(run.recorder.current()).toMatchObject({ phase: 'saving', problem: 'time-limit' });
        expect(run.worker().types()).toEqual(['start', 'stop']);

        run.worker().done();
        await settle();
        expect(run.finished).toEqual([{ label: 'Canvas', saved: expect.objectContaining({ copied: true }), problem: 'time-limit', repeatedFrames: 0 }]);
        expect(run.recorder.current()).toBeNull();
    });

    test('warns near the memory budget and ends the recording before it is spent', async () => {
        const run = setup();
        await run.recording();
        progress(run, 10, MEMORY_WARNING_BYTES);
        expect(run.recorder.current()?.warning).toBe('near-limit');

        progress(run, 11, MEMORY_FINISH_BYTES);
        expect(run.recorder.current()).toMatchObject({ phase: 'saving', problem: 'memory-limit' });

        const stopped = run.recorder.stop();
        run.worker().done();
        expect(await stopped).toMatchObject({ copied: true });
        expect(run.finished[0]?.problem).toBe('memory-limit');
    });

    test('warns when the encoder falls behind and counts the repeated frames', async () => {
        const run = setup();
        await run.recording();
        progress(run, 1, 0, 0);
        expect(run.recorder.current()?.warning).toBeNull();

        progress(run, 2, 0, 3);
        expect(run.recorder.current()).toMatchObject({ warning: 'falling-behind', repeatedFrames: 3 });

        const stopping = run.recorder.stop();

        run.worker().send({
            type: 'done',
            file: new ArrayBuffer(4),
            stats: { frames: 120, repeatedFrames: 5, sourceFrames: 240, staleTicks: 0, lateTicks: 0 }
        });

        await stopping;
        expect(run.finished[0]?.repeatedFrames).toBe(5);
    });

    test('a source that ends stops the recording once and saves it', async () => {
        const run = setup();
        await run.recording();
        run.worker().send({ type: 'sourceEnded' });
        run.worker().send({ type: 'sourceEnded' });
        expect(run.recorder.current()).toMatchObject({ phase: 'saving', problem: 'source-ended' });
        expect(run.worker().types()).toEqual(['start', 'stop']);

        run.worker().done();
        await settle();
        expect(run.finished).toEqual([expect.objectContaining({ problem: 'source-ended', saved: expect.objectContaining({ copied: true }) })]);
    });

    test('a node closed during the recording ends it once, saves it and says it was closed', async () => {
        const run = setup();
        const source = await run.recording();
        source.end('gone');
        // The tracks end right after, which the worker reports too; it is the same end.
        run.worker().send({ type: 'sourceEnded' });
        expect(run.recorder.current()).toMatchObject({ phase: 'saving', problem: 'source-gone' });
        expect(run.worker().types()).toEqual(['start', 'stop']);
        expect(source.closed).toBe(1);
        expect(source.endListeners.size).toBe(0);

        run.worker().done();
        await settle();
        expect(run.finished).toEqual([expect.objectContaining({ problem: 'source-gone', saved: expect.objectContaining({ copied: true }) })]);
    });

    test('a view that left the screen ends the recording with source-hidden', async () => {
        const run = setup();
        const source = await run.recording();
        source.end('hidden');
        run.worker().done();
        await settle();
        expect(run.finished[0]?.problem).toBe('source-hidden');
    });

    test('a target that goes away before the first frame fails the start with its reason', async () => {
        const run = setup();
        const source = fakeSource();
        const starting = run.recorder.start(AIM, 'Canvas', async () => source.opened, SETTINGS);
        await settle();
        source.end('gone');
        await expect(starting).rejects.toMatchObject({ problem: 'source-gone' });

        await settle();
        expect(run.recorder.current()).toBeNull();
        expect(source.closed).toBe(1);
    });

    test('a time-limit recording whose save failed keeps its reason when saved again', async () => {
        const files = fakeFiles({ failWrite: 0 });
        const run = setup({ files });
        await run.recording();
        progress(run, MAX_DURATION_MS / 1000);
        run.worker().done();
        await settle();
        expect(run.recorder.current()).toMatchObject({ phase: 'unsaved', problem: 'save-failed' });

        await run.recorder.retrySave();
        expect(run.finished[0]?.problem).toBe('time-limit');
    });
});

describe('Recorder window', () => {
    test('holds the window open while a recording runs, saves or waits', async () => {
        const run = setup();
        expect(run.unloadHeld()).toBe(false);

        const starting = run.recorder.start(AIM, 'Canvas', async () => fakeSource().opened, SETTINGS);
        expect(run.unloadHeld()).toBe(true);

        await settle();
        run.worker().send({ type: 'firstFrame' });
        await starting;
        expect(run.unloadHeld()).toBe(true);

        const stopping = run.recorder.stop();
        expect(run.unloadHeld()).toBe(true);

        run.worker().done();
        await stopping;
        expect(run.unloadHeld()).toBe(false);
    });

    test('tells its subscribers about every change and keeps the state stable in between', async () => {
        const run = setup();
        await run.recording();
        const before = run.changes();
        const state = run.recorder.current();
        expect(run.recorder.current()).toBe(state);

        run.worker().send({ type: 'progress', frames: 15, bytes: 10, repeatedFrames: 0 });
        expect(run.changes()).toBe(before);
        expect(run.recorder.current()).toBe(state);

        void run.recorder.stop();
        expect(run.changes()).toBeGreaterThan(before);
    });
});
