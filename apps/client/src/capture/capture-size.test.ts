import { describe, expect, test } from 'bun:test';
import { CAPTURE_MAX_AREA, CAPTURE_MAX_LONG_SIDE, captureFrameSize } from './capture-size';

describe('the size of a recording', () => {
    test('is the page as laid out times the device pixel ratio', () => {
        // A canvas node of 962 by 618 leaves a page of 960 by 540 under its border, header and toolbar.
        expect(captureFrameSize(960, 540, 2)).toEqual({ width: 1920, height: 1080, contentWidth: 1920, contentHeight: 1080 });
        // A canvas node of 1280 by 800 leaves 1278 by 722.
        expect(captureFrameSize(1278, 722, 2)).toEqual({ width: 2556, height: 1444, contentWidth: 2556, contentHeight: 1444 });
        // A browser view over a whole cell of 1280 by 800.
        expect(captureFrameSize(1280, 800, 2)).toEqual({ width: 2560, height: 1600, contentWidth: 2560, contentHeight: 1600 });
    });

    test('takes one to one and a fractional scale', () => {
        expect(captureFrameSize(1280, 800, 1)).toEqual({ width: 1280, height: 800, contentWidth: 1280, contentHeight: 800 });
        expect(captureFrameSize(1280, 800, 1.5)).toEqual({ width: 1920, height: 1200, contentWidth: 1920, contentHeight: 1200 });
    });

    test('pads an odd side by one pixel instead of scaling the page', () => {
        expect(captureFrameSize(1001, 701, 1)).toEqual({ width: 1002, height: 702, contentWidth: 1001, contentHeight: 701 });
    });

    test('scales a source above 3840 by 2160 down evenly and keeps both sides even', () => {
        const size = captureFrameSize(2560, 1350, 2);
        expect(size.contentWidth).toBe(3840);
        expect(size.contentHeight).toBe(2025);
        expect(size).toMatchObject({ width: 3840, height: 2026 });

        for (const [width, height] of [
            [2560, 1600],
            [5120, 1440],
            [1919, 1441],
            [3000, 3000]
        ]) {
            const capped = captureFrameSize(width, height, 2);
            expect(Math.max(capped.width, capped.height)).toBeLessThanOrEqual(CAPTURE_MAX_LONG_SIDE);
            expect(capped.contentWidth * capped.contentHeight).toBeLessThanOrEqual(CAPTURE_MAX_AREA);
            expect(capped.width % 2).toBe(0);
            expect(capped.height % 2).toBe(0);
            expect(capped.contentWidth / capped.contentHeight).toBeCloseTo(width / height, 2);
        }
    });

    test('never gives a side of zero', () => {
        expect(captureFrameSize(0, 0, 2)).toEqual({ width: 2, height: 2, contentWidth: 1, contentHeight: 1 });
    });
});
