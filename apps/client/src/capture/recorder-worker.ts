import type { CaptureSize } from '@/capture/capture-size';
import { KEY_FRAME_SECONDS } from './encoding';
import { FRAME_BORDER } from './paint';
import { drawPointer, type PointerContext } from './pointer-sprites';
import type { SourcePointer } from './types';

/*
 * What runs in the recording worker. It keeps only the latest frame of the source and, on every tick of
 * its own monotonic clock, draws that frame fitted on a canvas of the fixed size and hands the encoder one
 * frame with an exact timestamp: tick n is n / fps seconds, whatever the source did. A still page or a
 * source at another rate still gives a clip of exactly fps frames a second.
 *
 * The browser's parts (the clock, the canvas, the encoder and the muxer) come in as ports, so this file
 * runs in a test with fakes; `media-ports.ts` has the real ones and `recorder.worker.ts` wires them.
 */

/* A frame of the source; a `VideoFrame` in the worker. */
export interface SourceFrame {
    readonly displayWidth: number;
    readonly displayHeight: number;
    close(): void;
}

export interface WorkerClock {
    /* Monotonic milliseconds. */
    now(): number;

    sleep(ms: number): Promise<void>;
}

export type SurfaceContext = PointerContext & Pick<OffscreenCanvasRenderingContext2D, 'fillRect'>;

/* The canvas of the fixed size. `snapshot` takes what is on it as a frame for the encoder. */
export interface FrameSurface<Frame> {
    readonly context: SurfaceContext;
    drawFrame(frame: SourceFrame, x: number, y: number, width: number, height: number): void;
    snapshot(timestampUs: number, durationUs: number): Frame;
}

export interface Encoding<Frame> {
    encode(frame: Frame, keyFrame: boolean): void;

    /* Frames handed over and not yet encoded. */
    queueSize(): number;

    /* Bytes of encoded chunks so far, which is what the recording holds in memory. */
    encodedBytes(): number;

    /* Why the encoder or muxer failed, once it did. */
    failure(): string | null;

    /* Flushes the encoder and writes the MP4 with its index in front. */
    finish(): Promise<ArrayBuffer>;

    cancel(): void;
}

export interface RecorderPorts<Frame extends { close(): void }> {
    clock: WorkerClock;
    createSurface(width: number, height: number): FrameSurface<Frame>;

    /* Null when no H.264 encoder takes this size and cadence. */
    openEncoding(size: CaptureSize, fps: number): Promise<Encoding<Frame> | null>;
}

export type WorkerProblem = 'unsupported' | 'no-frames' | 'encoder-failed';

export type ToWorker =
    | {
          type: 'start';
          frames: ReadableStream<SourceFrame>;
          size: CaptureSize;

          /* The source as laid out at the start, so the pointer lands on the right pixel. */
          cssWidth: number;

          fps: number;
          drawPointer: boolean;
      }
    | { type: 'pointer'; pointer: SourcePointer }
    /* Ends the clip here and writes the file. */
    | { type: 'stop' }
    /* Ends without a file. */
    | { type: 'cancel' };

export interface RecordingStats {
    /* Frames in the clip, so its length is frames / fps. */
    frames: number;

    /* Ticks that encoded nothing because the encoder was behind: the frame before shows longer. */
    repeatedFrames: number;

    /* Frames the source gave. */
    sourceFrames: number;

    /* Ticks without a new source frame, which a still page has on every tick. */
    staleTicks: number;

    /* Ticks that came more than one interval late. */
    lateTicks: number;
}

export type FromWorker =
    | { type: 'firstFrame' }
    | { type: 'progress'; frames: number; bytes: number; repeatedFrames: number }
    | { type: 'sourceEnded' }
    | { type: 'done'; file: ArrayBuffer; stats: RecordingStats }
    | { type: 'failed'; problem: WorkerProblem; message: string }
    | { type: 'cancelled' };

export type PostToRecorder = (message: FromWorker, transfer?: Transferable[]) => void;

// The encoder may hold this many frames before a tick is left out; the deepest queue measured was 18.
export const MAX_ENCODE_QUEUE = 30;
// A source that gives nothing this long after it opened never will (a hidden page gives no frames).
export const FIRST_FRAME_TIMEOUT_MS = 5_000;
const FIRST_FRAME_POLL_MS = 5;
// The first frames after a cut (`cropTo`, `restrictTo`) may still be the whole window, of another shape.
// Until one has the clip's own shape, or this long passed, they are held back, so no clip opens on a
// flash of the window between borders.
export const MISFIT_GRACE_MS = 500;
// How far a frame's shape may stray from the clip's and still count as its own: rounding to whole pixels.
const SHAPE_TOLERANCE = 0.01;
// How often the recorder hears the clip's length and size, so its limits end a clip in time.
const PROGRESS_PER_SECOND = 4;

export interface FitRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

/* The source fitted in the content box, centered, on whole pixels. */
export function fitRect(sourceWidth: number, sourceHeight: number, boxWidth: number, boxHeight: number): FitRect {
    const scale = Math.min(boxWidth / sourceWidth, boxHeight / sourceHeight);
    const width = Math.min(boxWidth, Math.max(1, Math.round(sourceWidth * scale)));
    const height = Math.min(boxHeight, Math.max(1, Math.round(sourceHeight * scale)));

    return { x: Math.floor((boxWidth - width) / 2), y: Math.floor((boxHeight - height) / 2), width, height };
}

/* Whether a frame has the shape of the clip's content, so it is no frame from before a cut. */
export function fitsShape(frameWidth: number, frameHeight: number, size: CaptureSize): boolean {
    if (frameWidth <= 0 || frameHeight <= 0) {
        return false;
    }

    const want = size.contentWidth / size.contentHeight;

    return Math.abs(frameWidth / frameHeight - want) / want <= SHAPE_TOLERANCE;
}

/* The timestamp of tick n in microseconds; rounding each from n keeps the sum exact. */
export function tickTimestamp(tick: number, fps: number): number {
    return Math.round((tick * 1_000_000) / fps);
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

type Start = Extract<ToWorker, { type: 'start' }>;

class Recording<Frame extends { close(): void }> {
    private latest: SourceFrame | null = null;

    /* A frame of another shape, held back until the first of the clip's own shape or `MISFIT_GRACE_MS`. */
    private misfit: { frame: SourceFrame; since: number } | null = null;

    private dirty = false;
    private pointer: SourcePointer = { inside: false };

    // Source frame pixels per CSS pixel, from the first frame, so a source that changes size mid-clip
    // keeps its pointer on the right spot.
    private framePixelsPerCss: number | null = null;

    private stopping = false;
    private cancelled = false;
    private sourceEnded = false;
    /* Whether the recorder heard of the first frame; it ignores the end of a source it does not record yet. */
    private announced = false;

    private encoding: Encoding<Frame> | null = null;
    private reader: ReadableStreamDefaultReader<SourceFrame> | null = null;
    private readonly stats: RecordingStats = { frames: 0, repeatedFrames: 0, sourceFrames: 0, staleTicks: 0, lateTicks: 0 };

    private readonly start: Start;
    private readonly ports: RecorderPorts<Frame>;
    private readonly post: PostToRecorder;

    constructor(start: Start, ports: RecorderPorts<Frame>, post: PostToRecorder) {
        this.start = start;
        this.ports = ports;
        this.post = post;
    }

    setPointer(pointer: SourcePointer): void {
        this.pointer = pointer;
        this.dirty = true;
    }

    stop(cancel: boolean): void {
        this.stopping = true;
        this.cancelled ||= cancel;
        void this.reader?.cancel();
    }

    /* Always ends with one last word to the recorder, which waits for it. */
    async run(): Promise<void> {
        try {
            await this.record();
        } catch (error) {
            this.end();
            this.post({ type: 'failed', problem: 'encoder-failed', message: messageOf(error) });
            // Last, since an encoder that broke may refuse this too.
            this.encoding?.cancel();
        }
    }

    private async record(): Promise<void> {
        const { size, fps } = this.start;
        const encoding = await this.ports.openEncoding(size, fps);
        this.encoding = encoding;

        if (encoding === null) {
            this.end();
            this.post({ type: 'failed', problem: 'unsupported', message: `No H.264 encoder takes ${size.width} by ${size.height} at ${fps}` });

            return;
        }

        const surface = this.ports.createSurface(size.width, size.height);
        surface.context.fillStyle = FRAME_BORDER;
        surface.context.fillRect(0, 0, size.width, size.height);
        void this.read();

        if (!(await this.firstFrame())) {
            encoding.cancel();
            this.end();
            this.post(this.cancelled ? { type: 'cancelled' } : { type: 'failed', problem: 'no-frames', message: 'The source gave no frame' });

            return;
        }

        if (!this.cancelled) {
            this.announced = true;
            this.post({ type: 'firstFrame' });

            if (this.sourceEnded) {
                this.post({ type: 'sourceEnded' });
            }
        }

        const clock = this.ports.clock;
        const interval = 1000 / fps;
        const keyEvery = fps * KEY_FRAME_SECONDS;
        const progressEvery = Math.max(1, Math.round(fps / PROGRESS_PER_SECOND));
        const startedAt = clock.now();
        let keyPending = true;
        let tick = 0;

        while (!this.stopping) {
            const due = startedAt + tick * interval;
            const now = clock.now();

            if (now < due) {
                await clock.sleep(due - now);

                continue;
            }

            const failure = encoding.failure();

            if (failure !== null) {
                encoding.cancel();
                this.end();
                this.post({ type: 'failed', problem: 'encoder-failed', message: failure });

                return;
            }

            if (now - due > interval) {
                this.stats.lateTicks++;
            }

            keyPending ||= tick % keyEvery === 0;

            if (encoding.queueSize() >= MAX_ENCODE_QUEUE) {
                // The frame before shows one tick longer, and the recorder says how often.
                this.stats.repeatedFrames++;
            } else {
                if (this.dirty) {
                    this.paint(surface);
                } else {
                    this.stats.staleTicks++;
                }

                const timestamp = tickTimestamp(tick, fps);
                const frame = surface.snapshot(timestamp, tickTimestamp(tick + 1, fps) - timestamp);

                try {
                    encoding.encode(frame, keyPending);
                } finally {
                    frame.close();
                }

                keyPending = false;
            }

            tick++;
            this.stats.frames = tick;

            if (tick % progressEvery === 0) {
                this.post({ type: 'progress', frames: tick, bytes: encoding.encodedBytes(), repeatedFrames: this.stats.repeatedFrames });
            }
        }

        if (this.cancelled) {
            encoding.cancel();
            this.end();
            this.post({ type: 'cancelled' });

            return;
        }

        const file = await encoding.finish();
        this.end();
        this.post({ type: 'done', file, stats: { ...this.stats } }, [file]);
    }

    private async read(): Promise<void> {
        const reader = this.start.frames.getReader();
        this.reader = reader;

        try {
            while (true) {
                const { value, done } = await reader.read();

                if (done) {
                    break;
                }

                this.stats.sourceFrames++;

                if (this.latest === null && !fitsShape(value.displayWidth, value.displayHeight, this.start.size)) {
                    const since = this.misfit?.since ?? this.ports.clock.now();
                    this.misfit?.frame.close();
                    this.misfit = { frame: value, since };

                    if (this.stopping) {
                        break;
                    }

                    continue;
                }

                this.misfit?.frame.close();
                this.misfit = null;
                this.latest?.close();
                this.latest = value;
                this.dirty = true;

                if (this.stopping) {
                    break;
                }
            }
        } catch {
            // A source that errors has ended; what it gave so far stays in the clip.
        }

        if (!this.stopping) {
            this.sourceEnded = true;

            if (this.announced) {
                this.post({ type: 'sourceEnded' });
            }
        }
    }

    private async firstFrame(): Promise<boolean> {
        const clock = this.ports.clock;
        const opened = clock.now();

        while (this.latest === null) {
            // A source of another shape than measured still records, between borders, once it kept that shape.
            if (this.misfit !== null && clock.now() - this.misfit.since >= MISFIT_GRACE_MS) {
                this.latest = this.misfit.frame;
                this.misfit = null;
                this.dirty = true;

                break;
            }

            if (this.stopping || this.sourceEnded || clock.now() - opened >= FIRST_FRAME_TIMEOUT_MS) {
                return false;
            }

            await clock.sleep(FIRST_FRAME_POLL_MS);
        }

        return !this.stopping;
    }

    private paint(surface: FrameSurface<Frame>): void {
        this.dirty = false;
        const frame = this.latest;

        if (frame === null) {
            return;
        }

        const { size, cssWidth, drawPointer: drawsPointer } = this.start;
        const fit = fitRect(frame.displayWidth, frame.displayHeight, size.contentWidth, size.contentHeight);

        if (fit.x !== 0 || fit.y !== 0 || fit.width !== size.width || fit.height !== size.height) {
            surface.context.fillStyle = FRAME_BORDER;
            surface.context.fillRect(0, 0, size.width, size.height);
        }

        surface.drawFrame(frame, fit.x, fit.y, fit.width, fit.height);
        this.framePixelsPerCss ??= frame.displayWidth / Math.max(1, cssWidth);

        if (drawsPointer && this.pointer.inside) {
            // Frame pixels of the clip per CSS pixel of the source as it is now.
            const scale = (fit.width / frame.displayWidth) * this.framePixelsPerCss;
            drawPointer(surface.context, this.pointer.cursor, fit.x + this.pointer.x * scale, fit.y + this.pointer.y * scale, scale, this.pointer.pressed);
        }
    }

    private end(): void {
        this.stopping = true;
        void this.reader?.cancel();
        this.latest?.close();
        this.latest = null;
        this.misfit?.frame.close();
        this.misfit = null;
    }
}

/*
 * Answers the recorder's messages: one recording per worker, and a worker per recording. Returns the
 * handler for `onmessage`.
 */
export function serveRecorder<Frame extends { close(): void }>(ports: RecorderPorts<Frame>, post: PostToRecorder): (message: ToWorker) => void {
    let recording: Recording<Frame> | null = null;

    return (message) => {
        switch (message.type) {
            case 'start':
                if (recording === null) {
                    recording = new Recording(message, ports, post);
                    void recording.run();
                }

                return;
            case 'pointer':
                recording?.setPointer(message.pointer);

                return;
            case 'stop':
                recording?.stop(false);

                return;
            case 'cancel':
                recording?.stop(true);

                return;
        }
    };
}
