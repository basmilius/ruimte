import { samePlace } from '@/canvas-model/camera-history';
import { cameraToFit, type Camera, type Rect } from '@/canvas-model/math';

const PADDING = 48;

/* What reads well up close. "Zoom to node" goes further, but a small note would then fill the screen. */
const CLOSEST_ZOOM = 1.5;

/* Where a double-tap took the camera, and where it was before, for the next one to go back to. */
export interface SmartZoomStay {
    from: Camera;
    at: Camera;
}

interface SmartZoomMove {
    to: Camera;
    /* Null once the camera went back, so the next double-tap starts afresh. */
    stay: SmartZoomStay | null;
}

interface SmartZoomSurface {
    camera: Camera;
    viewport: { w: number; h: number };
    /* The camera that shows everything; null on an empty canvas. */
    overview: Camera | null;
}

/*
 * Where a double-tap with two fingers takes the camera: to the node under the fingers, or to everything on empty
 * canvas. Where the camera already stands there it goes back to where it came from, as smart zoom does in any Mac
 * app. Null when there is nowhere to go.
 */
export function smartZoom({ camera, viewport, overview }: SmartZoomSurface, target: Rect | null, stay: SmartZoomStay | null): SmartZoomMove | null {
    const to = target === null ? overview : cameraToFit(target, viewport, PADDING, CLOSEST_ZOOM);

    if (to === null) {
        return null;
    }

    const from = stay !== null && samePlace(stay.at, camera) ? stay.from : null;

    if (!samePlace(to, camera)) {
        // From one node to the next the way back stays where all of it started, but an overview is a start of its own.
        const start = from === null || (overview !== null && samePlace(overview, camera)) ? camera : from;

        return { to, stay: { from: start, at: to } };
    }

    const back = from ?? overview;

    return back === null || samePlace(back, camera) ? null : { to: back, stay: null };
}
