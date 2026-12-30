import { describe, expect, test } from 'bun:test';
import { createManualFrames } from '../../../testing/manual-frames';
import { createZoomGlide, NOTCH_FACTOR, passesDetent, wheelZoomOf } from './wheel-zoom';

describe('passesDetent', () => {
    test('is felt on passing 100% either way and on arriving at an end, once', () => {
        expect(passesDetent(0.98, 1.02)).toBe(true);
        expect(passesDetent(1.02, 1)).toBe(true);
        expect(passesDetent(3.9, 4)).toBe(true);
        expect(passesDetent(0.11, 0.1)).toBe(true);
    });

    test('is not felt between them, on leaving 100% or on pushing past an end', () => {
        expect(passesDetent(0.5, 0.6)).toBe(false);
        expect(passesDetent(1, 1.02)).toBe(false);
        expect(passesDetent(4, 4)).toBe(false);
    });
});

describe('wheelZoomOf', () => {
    test('a notch of a mouse wheel is one step in or out, under display scaling and counted in lines too', () => {
        expect(wheelZoomOf({ deltaY: -125, deltaMode: 0 })).toEqual({ kind: 'notch', factor: NOTCH_FACTOR });
        expect(wheelZoomOf({ deltaY: 100, deltaMode: 0 })).toEqual({ kind: 'notch', factor: 1 / NOTCH_FACTOR });
        expect(wheelZoomOf({ deltaY: 3, deltaMode: 1 })).toEqual({ kind: 'notch', factor: 1 / NOTCH_FACTOR });
        // Several notches in one event take as many steps.
        const step = wheelZoomOf({ deltaY: -300, deltaMode: 0 });
        expect(step.kind).toBe('notch');
        expect(step.factor).toBeCloseTo(NOTCH_FACTOR ** 3);
    });

    test('a pinch follows the fingers, and one coarse event cannot jump', () => {
        const small = wheelZoomOf({ deltaY: -4, deltaMode: 0 });
        expect(small.kind).toBe('pinch');
        expect(small.factor).toBeCloseTo(Math.exp(0.04));
        expect(wheelZoomOf({ deltaY: 39, deltaMode: 0 }).factor).toBeCloseTo(Math.exp(-0.25));
    });
});

function glideCamera(start: number) {
    let zoom = start;
    return {
        zoom: () => zoom,
        zoomAt: (factor: number) => {
            zoom *= factor;
        }
    };
}

describe('createZoomGlide', () => {
    test('moves over several frames, lands on the target and settles once', () => {
        const frames = createManualFrames();
        const camera = glideCamera(1);
        const settled: number[] = [];
        const glide = createZoomGlide(camera, () => settled.push(camera.zoom()), frames.clock);

        glide.add(NOTCH_FACTOR, { x: 10, y: 20 });
        frames.tick();
        expect(camera.zoom()).toBeGreaterThan(1);
        expect(camera.zoom()).toBeLessThan(NOTCH_FACTOR);

        for (let i = 0; i < 60 && frames.pending() > 0; i++) {
            frames.tick();
        }
        expect(camera.zoom()).toBeCloseTo(NOTCH_FACTOR, 10);
        expect(settled).toHaveLength(1);
    });

    test('notches that come in while it moves add up to as many steps', () => {
        const frames = createManualFrames();
        const camera = glideCamera(1);
        const glide = createZoomGlide(camera, () => undefined, frames.clock);

        glide.add(NOTCH_FACTOR, { x: 0, y: 0 });
        frames.tick();
        glide.add(NOTCH_FACTOR, { x: 0, y: 0 });
        glide.add(NOTCH_FACTOR, { x: 0, y: 0 });
        for (let i = 0; i < 60 && frames.pending() > 0; i++) {
            frames.tick();
        }
        expect(camera.zoom()).toBeCloseTo(NOTCH_FACTOR ** 3, 10);
    });

    test('stays within the zoom range', () => {
        const frames = createManualFrames();
        const camera = glideCamera(3.9);
        const glide = createZoomGlide(camera, () => undefined, frames.clock);
        for (let i = 0; i < 5; i++) {
            glide.add(NOTCH_FACTOR, { x: 0, y: 0 });
        }
        for (let i = 0; i < 60 && frames.pending() > 0; i++) {
            frames.tick();
        }
        expect(camera.zoom()).toBeCloseTo(4, 10);
    });

    test('a stop leaves the camera where it is and settles nothing', () => {
        const frames = createManualFrames();
        const camera = glideCamera(1);
        let settled = 0;
        const glide = createZoomGlide(camera, () => settled++, frames.clock);
        glide.add(NOTCH_FACTOR, { x: 0, y: 0 });
        frames.tick();
        const halfway = camera.zoom();
        glide.stop();
        frames.tick();
        expect(camera.zoom()).toBe(halfway);
        expect(settled).toBe(0);
    });
});
