import type { WheelInput } from '@/surface/canvas/use-wheel-camera';
import { pinchFactorOf, wheelZoomOf } from '@/surface/canvas/wheel-zoom';

/* How far the fingers close before the node goes back. No single wheel event reaches it, so one coarse event restores nothing. */
export const PINCH_BACK_ZOOM = 0.75;

/* A wheel event does not say that the fingers left the trackpad, so a pinch ends when none came for this long. */
export const PINCH_IDLE_MS = 200;

/* The share of the pinch the node follows, enough to see it coming. */
const FOLLOW_SHARE = 0.5;

interface PinchBackHost {
    maximized(): string | null;
    follow(nodeId: string, scale: number): void;
    springBack(nodeId: string): void;
    restore(nodeId: string): void;
}

export interface PinchBack {
    /*
     * True when the event was part of a pinch on a maximized node, or of the rest of one that restored it.
     * With `contentPinches` it came from content with a pinch of its own, where none begins.
     */
    wheel(e: WheelInput, contentPinches: boolean): boolean;
    dispose(): void;
}

/*
 * Closing two fingers on a maximized node brings it back to the canvas. The rest of that pinch is kept from
 * the camera, or it would zoom the canvas the person just came back to.
 */
export function createPinchBack(host: PinchBackHost): PinchBack {
    let zoom = 1;
    let restored = false;
    let lastAt = -Infinity;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const stopTimer = (): void => {
        if (timer !== null) {
            clearTimeout(timer);
            timer = null;
        }
    };

    return {
        wheel(e, contentPinches) {
            if (!e.ctrlKey) {
                return false;
            }

            // By the time of the events, since a slow restore holds up a timer and the events behind it alike.
            const going = e.timeStamp - lastAt <= PINCH_IDLE_MS;

            if (!going) {
                zoom = 1;
                restored = false;
            }

            if (restored) {
                lastAt = e.timeStamp;

                return true;
            }

            const nodeId = host.maximized();

            if (nodeId === null || contentPinches) {
                return false;
            }

            // A window that was busy gets the events it missed as one, as large as a notch, so only a first event can be a notch.
            if (!going && wheelZoomOf(e).kind === 'notch') {
                return false;
            }

            lastAt = e.timeStamp;
            zoom = Math.min(1, zoom * pinchFactorOf(e));
            stopTimer();

            if (zoom <= PINCH_BACK_ZOOM) {
                restored = true;
                host.restore(nodeId);

                return true;
            }

            host.follow(nodeId, 1 - (1 - zoom) * FOLLOW_SHARE);
            timer = setTimeout(() => {
                timer = null;
                zoom = 1;
                host.springBack(nodeId);
            }, PINCH_IDLE_MS);

            return true;
        },
        dispose: stopTimer
    };
}
