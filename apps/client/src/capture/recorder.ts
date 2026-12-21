import type { DesktopBridge } from '@ruimte/desktop-bridge';
import { captureFrameSize } from '@/canvas-model/capture-size';
import { desktop } from '@/desktop/bridge';
import { captureFileName } from './capture-file';
import { CaptureWriteAbandoned, forgetWritten, rememberWritten, writeCaptureFile } from './capture-output';
import type { FromWorker, SourceFrame, ToWorker } from './recorder-worker';
import type {
    CaptureAim,
    CaptureProblem,
    CaptureRecorder,
    CaptureWarning,
    FinishedCapture,
    OpenedSource,
    RecordingSettings,
    RecordingState,
    SavedCapture,
    SourceEndReason,
    SourceOpener
} from './types';

/*
 * The recorder of one window: it reserves the session, lets the source open, hands the frames to the
 * worker, watches the limits, and writes the file into Downloads. At most one recording per window, and
 * a recording that could not be saved is held until it is saved or discarded, so a new one never
 * replaces it. Every step after an await checks that its session is still the current one, since a stop
 * or a discard may have overtaken it.
 */

export const MAX_DURATION_MS = 5 * 60_000;
// The warning comes this long before the time limit ends the recording.
export const TIME_WARNING_MS = 30_000;
// What the encoded chunks of one recording may hold in memory; the spike's heaviest clip was 6.2 MB per
// 10 seconds, so this outlasts five minutes of all but the largest sizes.
export const MEMORY_BUDGET_BYTES = 128 * 1024 * 1024;
export const MEMORY_WARNING_BYTES = Math.round(MEMORY_BUDGET_BYTES * 0.8);
// Ends early enough that the bytes still to come before the stop and the index stay inside the budget.
export const MEMORY_FINISH_BYTES = Math.round(MEMORY_BUDGET_BYTES * 0.9);

/* A recording that could not start, with the reason the controls word. */
export class CaptureError extends Error {
    readonly problem: CaptureProblem;

    constructor(problem: CaptureProblem, message?: string) {
        super(message ?? `Recording failed: ${problem}`);
        this.problem = problem;
    }
}

export interface RecorderWorkerLink {
    post(message: ToWorker, transfer: Transferable[]): void;
    listen(listener: (message: FromWorker) => void): void;
    terminate(): void;
}

export interface RecorderDeps {
    createWorker(): RecorderWorkerLink;

    /* The frames of a video track as a stream the worker can take. */
    framesOf(track: MediaStreamTrack): ReadableStream<SourceFrame>;

    bridge(): DesktopBridge | null;
    pixelRatio(): number;

    /* Epoch milliseconds, for the timer and the file name. */
    now(): number;

    /* Where `beforeunload` is held while a recording runs or waits to be saved. */
    host: Pick<Window, 'addEventListener' | 'removeEventListener'> | null;
}

type WorkerEnd = Extract<FromWorker, { type: 'done' | 'failed' | 'cancelled' }>;

interface Session {
    state: RecordingState;
    readonly settings: RecordingSettings;
    readonly abort: AbortController;
    source: OpenedSource | null;
    worker: RecorderWorkerLink | null;
    stopPointer: (() => void) | null;

    /* Stops hearing why the source ended by itself. */
    stopEnded: (() => void) | null;

    started: { resolve(): void; reject(error: Error): void };

    /* Waits for the worker's last word once a stop asked for it. */
    onEnd: ((end: WorkerEnd) => void) | null;

    /* The save in flight, so a second stop waits on the same one. */
    saving: Promise<SavedCapture | null> | null;

    /* Why it ended on its own, kept while a failed save waits. */
    endReason: CaptureProblem | null;

    file: Uint8Array | null;
    fileName: string | null;
    repeatedFrames: number;
}

export class Recorder implements CaptureRecorder {
    private session: Session | null = null;
    private readonly listeners = new Set<() => void>();
    private readonly finishedListeners = new Set<(finished: FinishedCapture) => void>();
    private readonly deps: RecorderDeps;

    private readonly holdUnload = (event: Event): void => {
        if (this.session !== null) {
            event.preventDefault();
        }
    };

    constructor(deps: RecorderDeps) {
        this.deps = deps;
    }

    current(): RecordingState | null {
        return this.session?.state ?? null;
    }

    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);

        return () => this.listeners.delete(listener);
    }

    onFinished(listener: (finished: FinishedCapture) => void): () => void {
        this.finishedListeners.add(listener);

        return () => this.finishedListeners.delete(listener);
    }

    async start(aim: CaptureAim, label: string, open: SourceOpener, settings: RecordingSettings): Promise<void> {
        if (this.session !== null) {
            throw new CaptureError('busy');
        }

        let started!: Session['started'];

        const startedPromise = new Promise<void>((resolve, reject) => {
            started = { resolve, reject };
        });

        const session: Session = {
            state: { phase: 'starting', aim, label, startedAt: null, size: null, fps: settings.fps, repeatedFrames: 0, problem: null, warning: null },
            settings,
            abort: new AbortController(),
            source: null,
            worker: null,
            stopPointer: null,
            stopEnded: null,
            started,
            onEnd: null,
            saving: null,
            endReason: null,
            file: null,
            fileName: null,
            repeatedFrames: 0
        };

        this.session = session;
        // The clip "Save as" could still copy is let go, so two recordings are never held at once.
        forgetWritten();
        this.deps.host?.addEventListener('beforeunload', this.holdUnload);
        this.changed();

        const signal = session.abort.signal;
        const opening = open(signal);
        const overtaken = new Promise<null>((resolve) => signal.addEventListener('abort', () => resolve(null), { once: true }));
        let source: OpenedSource | null;

        try {
            source = await Promise.race([opening, overtaken]);
        } catch (error) {
            if (this.session !== session) {
                return;
            }

            this.clear(session);

            throw error;
        }

        if (source === null || this.session !== session) {
            // A stop or discard overtook the start: it ends now, and a source that still opens is closed.
            opening.then(
                (late) => late.close(),
                (error: unknown) => console.debug('[capture] a source no longer wanted failed to open', error)
            );

            return;
        }

        session.source = source;
        session.stopEnded = source.onEnded?.((reason) => this.onSourceEnded(session, reason)) ?? null;

        const track = source.stream.getVideoTracks()[0];

        if (track === undefined) {
            this.failStart(session, 'no-video');

            return startedPromise;
        }

        let frames: ReadableStream<SourceFrame>;

        try {
            frames = this.deps.framesOf(track);
        } catch {
            this.failStart(session, 'unsupported');

            return startedPromise;
        }

        const size = captureFrameSize(source.cssWidth, source.cssHeight, settings.scale === 'screen' ? this.deps.pixelRatio() : 1);
        this.update(session, { size });

        const worker = this.deps.createWorker();
        session.worker = worker;
        worker.listen((message) => this.onWorker(session, message));
        const drawPointer = settings.pointer && !source.pointerInFrames && source.onPointer !== undefined;
        worker.post({ type: 'start', frames, size, cssWidth: source.cssWidth, fps: settings.fps, drawPointer }, [frames]);

        if (drawPointer && source.onPointer) {
            session.stopPointer = source.onPointer((pointer) => worker.post({ type: 'pointer', pointer }, []));
        }

        return startedPromise;
    }

    async stop(): Promise<SavedCapture | null> {
        const session = this.session;

        if (session === null) {
            return null;
        }

        switch (session.state.phase) {
            case 'starting':
                this.cancel(session);

                return null;
            case 'recording':
                session.saving = this.finish(session);

                return session.saving;
            case 'saving':
                return session.saving;
            case 'unsaved':
                return null;
        }
    }

    async retrySave(): Promise<SavedCapture | null> {
        const session = this.session;

        if (session === null || session.state.phase !== 'unsaved' || session.file === null) {
            return null;
        }

        this.update(session, { phase: 'saving', problem: session.endReason });
        session.saving = this.save(session);

        return session.saving;
    }

    discard(): void {
        const session = this.session;

        if (session !== null) {
            this.cancel(session);
        }
    }

    private onWorker(session: Session, message: FromWorker): void {
        if (this.session !== session) {
            return;
        }

        switch (message.type) {
            case 'firstFrame':
                if (session.state.phase === 'starting') {
                    this.update(session, { phase: 'recording', startedAt: this.deps.now() });
                    session.started.resolve();
                }

                return;
            case 'progress':
                this.onProgress(session, message.frames, message.bytes, message.repeatedFrames);

                return;
            case 'sourceEnded':
                if (session.state.phase === 'recording') {
                    this.endOnItsOwn(session, 'source-ended');
                }

                return;
            case 'done':
            case 'failed':
            case 'cancelled':
                this.onWorkerEnd(session, message);

                return;
        }
    }

    /* What was recorded went away or out of sight: a recording ends, is saved and says why; a start fails. */
    private onSourceEnded(session: Session, reason: SourceEndReason): void {
        if (this.session !== session) {
            return;
        }

        const problem: CaptureProblem = reason === 'gone' ? 'source-gone' : 'source-hidden';

        if (session.state.phase === 'recording') {
            this.endOnItsOwn(session, problem);
        } else if (session.state.phase === 'starting') {
            this.failStart(session, problem);
        }
    }

    private onProgress(session: Session, frames: number, bytes: number, repeatedFrames: number): void {
        if (session.state.phase !== 'recording') {
            return;
        }

        const duration = (frames / session.settings.fps) * 1000;

        if (duration >= MAX_DURATION_MS) {
            this.endOnItsOwn(session, 'time-limit');

            return;
        }

        if (bytes >= MEMORY_FINISH_BYTES) {
            this.endOnItsOwn(session, 'memory-limit');

            return;
        }

        let warning: CaptureWarning | null = session.state.warning ?? null;

        if (repeatedFrames > session.repeatedFrames) {
            warning = 'falling-behind';
        }

        if (duration >= MAX_DURATION_MS - TIME_WARNING_MS || bytes >= MEMORY_WARNING_BYTES) {
            warning = 'near-limit';
        }

        session.repeatedFrames = repeatedFrames;

        if (warning !== session.state.warning || repeatedFrames !== session.state.repeatedFrames) {
            this.update(session, { warning, repeatedFrames });
        }
    }

    private endOnItsOwn(session: Session, reason: CaptureProblem): void {
        session.endReason = reason;
        this.update(session, { problem: reason });
        session.saving = this.finish(session);
    }

    private onWorkerEnd(session: Session, end: WorkerEnd): void {
        if (session.onEnd !== null) {
            session.onEnd(end);

            return;
        }

        if (end.type === 'failed') {
            const problem: CaptureProblem = end.problem;

            if (session.state.phase === 'starting') {
                this.failStart(session, problem, end.message);

                return;
            }

            // The encoder failed mid-recording: nothing can be written.
            this.teardown(session);
            const repeatedFrames = session.repeatedFrames;
            this.clear(session);
            this.emitFinished({ label: session.state.label, saved: null, problem, repeatedFrames });
        }
    }

    /* Ends the clip here, waits for the file and saves it. */
    private async finish(session: Session): Promise<SavedCapture | null> {
        this.update(session, { phase: 'saving', warning: null });
        session.stopPointer?.();
        session.stopPointer = null;

        const ended = new Promise<WorkerEnd>((resolve) => {
            session.onEnd = resolve;
        });

        session.worker?.post({ type: 'stop' }, []);
        // The clip ends at the stop, so the source and the shell's grant go at once.
        this.closeSource(session);
        const end = await ended;
        session.worker?.terminate();
        session.worker = null;

        if (this.session !== session) {
            return null;
        }

        if (end.type !== 'done') {
            const problem = end.type === 'failed' ? end.problem : session.endReason;
            this.clear(session);
            this.emitFinished({ label: session.state.label, saved: null, problem, repeatedFrames: session.repeatedFrames });

            return null;
        }

        session.file = new Uint8Array(end.file);
        session.repeatedFrames = end.stats.repeatedFrames;
        session.fileName = captureFileName(session.state.label, new Date(session.state.startedAt ?? this.deps.now()), 'mp4');
        this.update(session, { repeatedFrames: end.stats.repeatedFrames });

        return this.save(session);
    }

    private async save(session: Session): Promise<SavedCapture | null> {
        const file = session.file;
        const name = session.fileName;
        const bridge = this.deps.bridge();
        const files = bridge?.captureFiles;

        if (file === null || name === null) {
            return null;
        }

        let path: string;

        try {
            if (!files) {
                throw new Error('This desktop app cannot write a recording into Downloads');
            }

            path = await writeCaptureFile(files, name, 'video/mp4', file, () => this.session === session);
        } catch (error) {
            if (this.session !== session || error instanceof CaptureWriteAbandoned) {
                return null;
            }

            console.warn('[capture] the recording was not saved', error);
            this.update(session, { phase: 'unsaved', problem: 'save-failed' });

            return null;
        }

        if (this.session !== session) {
            return null;
        }

        rememberWritten(path, file, 'video/mp4');
        // Only the shell's own answer makes it copied.
        let copied = false;

        if (session.settings.copyAfter && bridge?.copyFiles) {
            try {
                copied = await bridge.copyFiles([path]);
            } catch (error) {
                console.warn('[capture] the recording was saved but not copied', error);
            }
        }

        const saved: SavedCapture = { path, copied };

        if (this.session === session) {
            this.clear(session);
            this.emitFinished({ label: session.state.label, saved, problem: session.endReason, repeatedFrames: session.repeatedFrames });
        }

        return saved;
    }

    private failStart(session: Session, problem: CaptureProblem, message?: string): void {
        this.teardown(session);
        this.clear(session);
        session.started.reject(new CaptureError(problem, message));
    }

    /* Stops whatever runs without a file, and lets go of a held one. */
    private cancel(session: Session): void {
        session.abort.abort();
        session.worker?.post({ type: 'cancel' }, []);
        this.teardown(session);
        this.clear(session);
        session.started.resolve();
        // A stop waiting for the worker's file hears it is gone.
        session.onEnd?.({ type: 'cancelled' });
    }

    private teardown(session: Session): void {
        session.stopPointer?.();
        session.stopPointer = null;
        this.closeSource(session);
        session.worker?.terminate();
        session.worker = null;
    }

    private closeSource(session: Session): void {
        session.stopEnded?.();
        session.stopEnded = null;
        const source = session.source;
        session.source = null;
        source?.close();
    }

    private clear(session: Session): void {
        if (this.session !== session) {
            return;
        }

        this.session = null;
        session.file = null;
        this.deps.host?.removeEventListener('beforeunload', this.holdUnload);
        this.changed();
    }

    private update(session: Session, patch: Partial<RecordingState>): void {
        session.state = { ...session.state, ...patch };

        if (this.session === session) {
            this.changed();
        }
    }

    private changed(): void {
        for (const listener of this.listeners) {
            listener();
        }
    }

    private emitFinished(finished: FinishedCapture): void {
        for (const listener of this.finishedListeners) {
            listener(finished);
        }
    }
}

interface TrackProcessorConstructor {
    new (init: { track: MediaStreamTrack }): { readable: ReadableStream<VideoFrame> };
}

function framesOfTrack(track: MediaStreamTrack): ReadableStream<SourceFrame> {
    // Chromium has it in the window as well as in a worker; the spike took the frames this way.
    const Processor = (globalThis as { MediaStreamTrackProcessor?: TrackProcessorConstructor }).MediaStreamTrackProcessor;

    if (Processor === undefined) {
        throw new Error('This window cannot read the frames of a track');
    }

    return new Processor({ track }).readable;
}

function workerLink(): RecorderWorkerLink {
    const worker = new Worker(new URL('./recorder.worker.ts', import.meta.url), { type: 'module' });

    return {
        post: (message, transfer) => worker.postMessage(message, transfer),
        listen: (listener) => {
            worker.onmessage = (event: MessageEvent<FromWorker>) => listener(event.data);
            worker.onerror = (event) => listener({ type: 'failed', problem: 'encoder-failed', message: event.message });
        },
        terminate: () => worker.terminate()
    };
}

export function browserRecorderDeps(): RecorderDeps {
    return {
        createWorker: workerLink,
        framesOf: framesOfTrack,
        bridge: desktop,
        pixelRatio: () => window.devicePixelRatio || 1,
        now: () => Date.now(),
        host: window
    };
}

let windowRecorder: Recorder | null = null;

/* The one recorder of this window. */
export function captureRecorder(): CaptureRecorder {
    windowRecorder ??= new Recorder(browserRecorderDeps());

    return windowRecorder;
}
