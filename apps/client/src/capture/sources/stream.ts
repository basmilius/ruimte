import type { CaptureGrant, CaptureTarget, DesktopBridge } from '@ruimte/desktop-bridge';
import { captureFrameSize } from '@/canvas-model/capture-size';
import type { CaptureScale, RecordingSettings } from '@/capture/types';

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
    userMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
    devicePixelRatio(): number;
    cropTarget: CutTargetClass | null;
    restrictionTarget: CutTargetClass | null;
}

export function liveStreamDeps(bridge: StreamDeps['bridge']): StreamDeps {
    return {
        bridge,
        displayMedia: (constraints) => navigator.mediaDevices.getDisplayMedia(constraints),
        userMedia: (constraints) => navigator.mediaDevices.getUserMedia(constraints),
        devicePixelRatio: () => window.devicePixelRatio,
        cropTarget: (globalThis as { CropTarget?: CutTargetClass }).CropTarget ?? null,
        restrictionTarget: (globalThis as { RestrictionTarget?: CutTargetClass }).RestrictionTarget ?? null
    };
}

export type StreamSettings = Pick<RecordingSettings, 'fps' | 'scale'>;

export function scaleOf(scale: CaptureScale, deps: Pick<StreamDeps, 'devicePixelRatio'>): number {
    return scale === 'screen' ? deps.devicePixelRatio() : 1;
}

/* The frames a source is asked for: the size the recording will have and twice its cadence (`b1`). */
export function frameConstraints(cssWidth: number, cssHeight: number, settings: StreamSettings, deps: Pick<StreamDeps, 'devicePixelRatio'>) {
    const size = captureFrameSize(cssWidth, cssHeight, scaleOf(settings.scale, deps));
    return { width: size.contentWidth, height: size.contentHeight, frameRate: settings.fps * 2 };
}

export function stopStream(stream: MediaStream): void {
    for (const track of stream.getTracks()) {
        track.stop();
    }
}

export function throwIfAborted(signal: AbortSignal): void {
    if (signal.aborted) {
        throw signal.reason ?? new Error('aborted');
    }
}

/*
 * Asks the shell to let this window record a target once and takes the stream it allowed, with the
 * size and the rate as constraints: without them Chromium picks a size of its own, with black bars on
 * the `tab-source` route. Ends the grant on any failure.
 */
export async function openTargetStream(
    target: CaptureTarget,
    cssWidth: number,
    cssHeight: number,
    settings: StreamSettings,
    deps: StreamDeps,
    signal: AbortSignal
): Promise<MediaStream> {
    const bridge = deps.bridge;
    if (bridge?.armCapture === undefined) {
        throw new Error('capture-unsupported');
    }
    const { width, height, frameRate } = frameConstraints(cssWidth, cssHeight, settings, deps);
    let grant: CaptureGrant | null = null;
    try {
        grant = await bridge.armCapture(target);
        if (grant === null) {
            throw new Error('capture-refused');
        }
        throwIfAborted(signal);
        const stream =
            grant.route === 'display-media'
                ? await deps.displayMedia({
                      audio: false,
                      video: { width: { ideal: width, max: width }, height: { ideal: height, max: height }, frameRate: { ideal: frameRate, max: frameRate } }
                  })
                : await deps.userMedia({
                      audio: false,
                      // The tab route only knows Chromium's old mandatory constraints.
                      video: {
                          mandatory: {
                              chromeMediaSource: 'tab',
                              chromeMediaSourceId: grant.sourceId,
                              minWidth: width,
                              maxWidth: width,
                              minHeight: height,
                              maxHeight: height,
                              maxFrameRate: frameRate
                          }
                      } as unknown as MediaTrackConstraints
                  });
        if (signal.aborted) {
            stopStream(stream);
            throwIfAborted(signal);
        }
        return stream;
    } catch (error) {
        bridge.endCapture?.(target);
        throw error;
    }
}

export type CutMode = 'restrict' | 'crop';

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
    const { width, height, frameRate } = frameConstraints(cssWidth, cssHeight, settings, deps);
    await track.applyConstraints({
        width: { ideal: width, max: width },
        height: { ideal: height, max: height },
        frameRate: { ideal: frameRate, max: frameRate }
    });
    return cut;
}

/* Whether Chromium draws its own pointer into the frames, which it reports as `motion` or `always`. */
export function pointerInFramesOf(stream: MediaStream): boolean {
    const cursor = (stream.getVideoTracks()[0]?.getSettings() as { cursor?: string } | undefined)?.cursor;
    return cursor === 'motion' || cursor === 'always';
}
