import { describe, expect, test } from 'bun:test';
import type { Camera } from '@/canvas-model/math';
import { smartZoom, type SmartZoomStay } from '@/canvas/smart-zoom';

const VIEWPORT = { w: 1000, h: 800 };
const OVERVIEW: Camera = { x: 10, y: 20, zoom: 0.2 };
const START: Camera = { x: 100, y: 50, zoom: 0.4 };
const WIDE = { x: 0, y: 0, w: 1808, h: 400 };
const SMALL = { x: 3000, y: 0, w: 100, h: 100 };

function tap(camera: Camera, target: typeof WIDE | null, stay: SmartZoomStay | null = null): NonNullable<ReturnType<typeof smartZoom>> {
    const move = smartZoom({ camera, viewport: VIEWPORT, overview: OVERVIEW }, target, stay);

    if (move === null) {
        throw new Error('the camera stayed where it was');
    }

    return move;
}

describe('smartZoom', () => {
    test('fits the node under the fingers, and goes back on the second double-tap', () => {
        const there = tap(START, WIDE);
        expect(there.to.zoom).toBe(0.5);

        const back = tap(there.to, WIDE, there.stay);
        expect(back.to).toEqual(START);

        // The third is the first again.
        expect(tap(back.to, WIDE, back.stay).to).toEqual(there.to);
    });

    test('stops before a small node fills the screen', () => {
        expect(tap(START, SMALL).to.zoom).toBe(1.5);
    });

    test('goes from node to node and back to where the first one started', () => {
        const first = tap(START, WIDE);
        const second = tap(first.to, SMALL, first.stay);

        expect(tap(second.to, SMALL, second.stay).to).toEqual(START);
    });

    test('goes back to the overview it zoomed in from, not to what was before that', () => {
        const all = tap(START, null);
        const node = tap(all.to, WIDE, all.stay);

        expect(tap(node.to, WIDE, node.stay).to).toEqual(OVERVIEW);
    });

    test('forgets the way back once the person moved the camera', () => {
        const there = tap(START, WIDE);
        const moved = { ...there.to, x: there.to.x + 300 };

        expect(tap(moved, WIDE, there.stay)).toEqual({ to: there.to, stay: { from: moved, at: there.to } });
    });

    test('shows everything on empty canvas, and from a node another way led to', () => {
        expect(tap(START, null).to).toEqual(OVERVIEW);
        expect(tap(tap(START, WIDE).to, WIDE).to).toEqual(OVERVIEW);
    });

    test('goes nowhere on a canvas with nothing on it', () => {
        expect(smartZoom({ camera: START, viewport: VIEWPORT, overview: null }, null, null)).toBeNull();
    });
});
