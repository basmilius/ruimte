import { describe, expect, test } from 'bun:test';
import { canvasPagePlace, maximizedPageHeight } from '@/browser/page-place';
import { captureFrameSize } from '@/canvas-model/capture-size';

const node = { x: 100, y: 50, w: 962, h: 618 };

describe('a page on a canvas', () => {
    test('is laid out at the same size at 23% canvas zoom as at 100%, so a recording of it is too', () => {
        const near = canvasPagePlace(node, { x: 0, y: 0, zoom: 1 });
        const far = canvasPagePlace(node, { x: 0, y: 0, zoom: 0.23 });
        expect({ width: far.width, height: far.height }).toEqual({ width: near.width, height: near.height });
        expect(near).toMatchObject({ width: 960, height: 540 });
        expect(captureFrameSize(far.width, far.height, 2)).toEqual(captureFrameSize(near.width, near.height, 2));
        expect(captureFrameSize(far.width, far.height, 2)).toMatchObject({ width: 1920, height: 1080 });
    });

    test('moves with the camera, which scales only where it stands', () => {
        const place = canvasPagePlace(node, { x: 10, y: 20, zoom: 0.5 });
        expect(place.left).toBe(10 + 101 * 0.5);
        expect(place.top).toBe(20 + (50 + 1 + 39 + 37) * 0.5);
    });

    test('maximized fills its cell under the header and the toolbar', () => {
        expect(maximizedPageHeight(616)).toBe(540);
        expect(maximizedPageHeight(10)).toBe(1);
    });
});
