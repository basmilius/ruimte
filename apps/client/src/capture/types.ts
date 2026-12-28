import type { CaptureFpsChoice, CaptureScaleChoice } from '@/state/settings';

/*
 * The seams between the parts of a capture, so the recorder, the sources and the controls are built
 * apart: the recorder knows no source, a source knows no encoder, and the controls only start, stop and
 * read the state. The rules are in `apps/client/src/capture/CLAUDE.md`.
 */

export type CaptureKind = 'video' | 'screenshot';

/* What a person pointed at in the picker. */
export type CaptureAim = { kind: 'window' } | { kind: 'view'; viewId: string } | { kind: 'node'; viewId: string; nodeId: string };

export interface RecordingSettings {
    fps: CaptureFpsChoice;
    scale: CaptureScaleChoice;

    /* Puts the finished file on the clipboard. */
    copyAfter: boolean;
}

/* The mouse over what is recorded, in CSS pixels of the source, or gone when it left. */
export type SourcePointer = { inside: true; x: number; y: number; cursor: string; pressed: boolean } | { inside: false };

/*
 * Why a source ended without a stop: what it showed went away (a node removed, a view closed, a page
 * closed) or is no longer drawn (folded, in a group that folded, another node maximized, a view moved
 * to a background tab).
 */
export type SourceEndReason = 'gone' | 'hidden';

/*
 * A source the recorder draws from. The stream is asked at twice the cadence, so the recorder's clock
 * and the source never run into each other.
 */
export interface OpenedSource {
    stream: MediaStream;

    /* The source as laid out, before any canvas zoom; fixed at the start with `captureFrameSize`. */
    cssWidth: number;

    cssHeight: number;

    /* Whether the frames already show Chromium's own pointer, so the recorder never draws a second one. */
    pointerInFrames: boolean;

    /* Pointer samples when the recorder has to draw the pointer itself. */
    onPointer?(listener: (pointer: SourcePointer) => void): () => void;

    /* Why the source ended by itself, told just before its tracks end, so the recorder finishes, saves
       and says why. Not told for a `close()`. */
    onEnded(listener: (reason: SourceEndReason) => void): () => void;

    /* Called once, on stop or failure: ends the tracks and the shell's grant. */
    close(): void;
}

/*
 * Opens a source after the recorder reserved the session, so a hidden page can first be made live. The
 * signal aborts a start that a stop overtook.
 */
export type SourceOpener = (signal: AbortSignal) => Promise<OpenedSource>;

type RecordingPhase = 'starting' | 'recording' | 'saving' | 'unsaved';

/*
 * Why a recording ended on its own or could not start; the controls word it.
 * `busy`: another recording of this window is running or waits to be saved. `source-gone` and
 * `source-hidden` are a source's own `SourceEndReason`; `source-ended` a track that ended without one.
 */
export type CaptureProblem =
    | 'busy'
    | 'no-video'
    | 'no-frames'
    | 'unsupported'
    | 'encoder-failed'
    | 'time-limit'
    | 'memory-limit'
    | 'source-ended'
    | 'source-gone'
    | 'source-hidden';

/* Said while recording: `near-limit` before the time or memory limit ends it, `falling-behind` once a frame was repeated. */
export type CaptureWarning = 'near-limit' | 'falling-behind';

export interface RecordingState {
    phase: RecordingPhase;
    aim: CaptureAim;

    /* What the controls call it, such as the title of the view or node. */
    label: string;

    /* From the first usable frame; null while starting. */
    startedAt: number | null;

    warning?: CaptureWarning | null;
}

export interface SavedCapture {
    path: string;

    /* Whether the file is on the clipboard; only true once the shell confirmed it. */
    copied: boolean;

    /* The clipboard is the only place it went: `path` is the name it would have had. */
    saveFailed?: true;
}

/* A recording that is done: saved, or lost with the reason. One that could not be saved stays `unsaved` instead. */
export interface FinishedCapture {
    saved: SavedCapture | null;
    problem: CaptureProblem | null;
}

/* What the recorder offers the rest of the client. At most one recording per window. */
export interface CaptureRecorder {
    start(aim: CaptureAim, label: string, open: SourceOpener, settings: RecordingSettings): Promise<void>;
    stop(): Promise<SavedCapture | null>;

    /* Tries the save of a recording held after a failed write again. */
    retrySave(): Promise<SavedCapture | null>;

    discard(): void;
    current(): RecordingState | null;
    subscribe(listener: () => void): () => void;

    /* Every recording that is done, also one that ended on its own, so the controls can say where it went
       or why it was lost; the controls say each file once, whether this or the result of a stop comes first. */
    onFinished(listener: (finished: FinishedCapture) => void): () => void;
}
