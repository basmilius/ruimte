import type { CaptureGrant, CaptureTarget, DesktopBridge } from '@ruimte/desktop-bridge';
import { captureFrameSize, pixelsPerCssPixel } from '@/capture/capture-size';
import type { RecordingSettings } from '@/capture/types';

/* Region Capture and Element Capture, which TypeScript's DOM library does not know yet. */
interface CutTargetClass {
    fromElement(element: Element): Promise<unknown>;
}

interface CuttableTrack extends MediaStreamTrack {
    cropTo?(target: unknown): Promise<void>;
    restrictTo?(target: unknown): Promise<void>;
}

/* What opening a stream needs of the window, so a test hands in fakes. */
export interface StreamDeps {
    bridge: Pick<DesktopBridge, 'armCapture' | 'endCapture'> | null;
    displayMedia(constraints: DisplayMediaStreamOptions): Promise<MediaStream>;
    devicePixelRatio(): number;
    cropTarget: CutTargetClass | null;
    restrictionTarget: CutTargetClass | null;
}

export function liveStreamDeps(bridge: StreamDeps['bridge']): StreamDeps {
    return {
        bridge,
        displayMedia: (constraints) => navigator.mediaDevices.getDisplayMedia(constraints),
        devicePixelRatio: () => window.devicePixelRatio,
        cropTarget: (globalThis as { CropTarget?: CutTargetClass }).CropTarget ?? null,
        restrictionTarget: (globalThis as { RestrictionTarget?: CutTargetClass }).RestrictionTarget ?? null
    };
}

export type StreamSettings = Pick<RecordingSettings, 'fps' | 'scale'>;

/* The frames a source is asked for: the size the recording will have and twice its cadence. */
function frameConstraints(cssWidth: number, cssHeight: number, settings: StreamSettings, deps: Pick<StreamDeps, 'devicePixelRatio'>): MediaTrackConstraints {
    const { contentWidth, contentHeight } = captureFrameSize(cssWidth, cssHeight, pixelsPerCssPixel(settings.scale, deps.devicePixelRatio()));
    const frameRate = settings.fps * 2;

    return {
        width: { ideal: contentWidth, max: contentWidth },
        height: { ideal: contentHeight, max: contentHeight },
        frameRate: { ideal: frameRate, max: frameRate }
    };
}

export function stopStream(stream: MediaStream): void {
    for (const track of stream.getTracks()) {
        track.stop();
    }
}

export interface TargetStream {
    stream: MediaStream;
    endGrant(): void;
}

/*
 * Asks the shell to let this window record a target once and takes the stream it allowed, with the
 * size and the rate as constraints: without them Chromium picks a size of its own, with black bars.
 * Ends the grant on any failure.
 */
export async function openTargetStream(
    target: CaptureTarget,
    cssWidth: number,
    cssHeight: number,
    settings: StreamSettings,
    deps: StreamDeps,
    signal: AbortSignal
): Promise<TargetStream> {
    const bridge = deps.bridge;

    if (bridge?.armCapture === undefined) {
        throw new Error('capture-unsupported');
    }

    const video = frameConstraints(cssWidth, cssHeight, settings, deps);
    let grant: CaptureGrant | null = null;

    try {
        grant = await bridge.armCapture(target);

        if (grant === null) {
            throw new Error('capture-refused');
        }

        signal.throwIfAborted();
        const stream = await deps.displayMedia({ audio: false, video });

        if (signal.aborted) {
            stopStream(stream);
            signal.throwIfAborted();
        }

        const { id } = grant;

        return { stream, endGrant: () => bridge.endCapture?.(id) };
    } catch (error) {
        if (grant !== null) {
            bridge.endCapture?.(grant.id);
        }

        throw error;
    }
}

type CutMode = 'restrict' | 'crop';

/*
 * Cuts a stream of the window down to one element: Element Capture leaves out whatever lies over it
 * and needs `isolation: isolate` on the element, or it gives no frames at all; Region Capture only cuts
 * the rectangle. A cut frame is scaled to the window's constraints, so the size is set again after.
 * Answers which cut it made.
 */
export async function cutTo(
    stream: MediaStream,
    element: Element,
    prefer: CutMode,
    cssWidth: number,
    cssHeight: number,
    settings: StreamSettings,
    deps: StreamDeps
): Promise<CutMode> {
    const track = stream.getVideoTracks()[0] as CuttableTrack | undefined;

    if (track === undefined) {
        throw new Error('capture-no-track');
    }

    let cut: CutMode | null = null;

    if (prefer === 'restrict' && deps.restrictionTarget !== null && track.restrictTo !== undefined) {
        try {
            await track.restrictTo(await deps.restrictionTarget.fromElement(element));
            cut = 'restrict';
        } catch {
            // An element Chromium cannot restrict to is still cut to its rectangle below.
        }
    }

    if (cut === null) {
        if (deps.cropTarget === null || track.cropTo === undefined) {
            throw new Error('capture-cut-unsupported');
        }

        await track.cropTo(await deps.cropTarget.fromElement(element));
        cut = 'crop';
    }

    await track.applyConstraints(frameConstraints(cssWidth, cssHeight, settings, deps));

    return cut;
}

/* Whether Chromium draws its own pointer into the frames, which it reports as `motion` or `always`. */
export function pointerInFramesOf(stream: MediaStream): boolean {
    const cursor = (stream.getVideoTracks()[0]?.getSettings() as { cursor?: string } | undefined)?.cursor;

    return cursor === 'motion' || cursor === 'always';
}
