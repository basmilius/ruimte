import type { Camera } from '@/canvas-model/math';
import { windowFrames, type FrameClock } from '@/surface/canvas/pan-batch';

export const GLIDE_MS = 320;

interface GlidingCamera {
    read(): Camera;
    write(camera: Camera): void;
}

export interface CameraGlide {
    to(target: Camera): void;
    /* Stops where the camera is now. */
    stop(): void;
}

function eased(share: number): number {
    return share < 0.5 ? 4 * share ** 3 : 1 - (2 - 2 * share) ** 3 / 2;
}

/*
 * The camera on its way between two others. The zoom takes equal steps by ratio and one point of the surface stays
 * where it is on screen, so it reads as a pinch around that point rather than as a zoom and a pan at once.
 */
export function cameraBetween(from: Camera, to: Camera, share: number): Camera {
    if (share >= 1) {
        return to;
    }

    const ratio = to.zoom / from.zoom;
    const zoom = from.zoom * ratio ** share;
    // Without a zoom to speak of there is no such point, and the camera moves in a straight line.
    const moved = Math.abs(ratio - 1) < 0.001 ? share : (zoom / from.zoom - 1) / (ratio - 1);

    return { zoom, x: from.x + (to.x - from.x) * moved, y: from.y + (to.y - from.y) * moved };
}

export function createCameraGlide(camera: GlidingCamera, frames: FrameClock = windowFrames, now: () => number = () => performance.now()): CameraGlide {
    let frame: number | null = null;

    const stop = (): void => {
        if (frame !== null) {
            frames.cancel(frame);
            frame = null;
        }
    };

    return {
        to(target) {
            stop();

            const from = camera.read();
            const startedAt = now();
            let last = from;

            const step = (): void => {
                frame = null;

                // Something else moved the camera meanwhile, such as a shortcut, and that is where the person wants it.
                if (camera.read() !== last) {
                    return;
                }

                const share = Math.min(1, (now() - startedAt) / GLIDE_MS);
                last = cameraBetween(from, target, eased(share));
                camera.write(last);

                if (share < 1) {
                    frame = frames.request(step);
                }
            };

            frame = frames.request(step);
        },
        stop
    };
}
