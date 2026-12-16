import { describe, expect, test } from 'bun:test';
import { clampTabLeft, gapLeft, positionAfterLifting, wantsNewTab } from './tab-drop';

describe('positionAfterLifting', () => {
    test('shifts the gaps behind the dragged tab down by one, and leaves them alone for a tab from elsewhere', () => {
        const ids = ['a', 'b', 'c'];
        expect(positionAfterLifting(ids, 1, 'b')).toBe(1);
        expect(positionAfterLifting(ids, 2, 'b')).toBe(1);
        expect(positionAfterLifting(ids, 3, 'b')).toBe(2);
        expect(positionAfterLifting(ids, 2, 'x')).toBe(2);
        expect(positionAfterLifting(ids, 3, null)).toBe(3);
    });
});

describe('wantsNewTab', () => {
    test('is Cmd on macOS and Ctrl elsewhere', () => {
        expect(wantsNewTab({ metaKey: true, ctrlKey: false }, true)).toBe(true);
        expect(wantsNewTab({ metaKey: false, ctrlKey: true }, true)).toBe(false);
        expect(wantsNewTab({ metaKey: false, ctrlKey: true }, false)).toBe(true);
        expect(wantsNewTab({ metaKey: true, ctrlKey: false }, false)).toBe(false);
    });
});

describe('gapLeft', () => {
    test('is the left edge of the tab after the gap, the right edge of the last tab after it, and the fallback without tabs', () => {
        const rects = [
            { left: 0, right: 100 },
            { left: 100, right: 180 },
            { left: 180, right: 300 }
        ];
        expect(gapLeft(rects, 2, 7)).toBe(180);
        expect(gapLeft(rects, 3, 7)).toBe(300);
        expect(gapLeft([], 0, 7)).toBe(7);
    });
});

describe('clampTabLeft', () => {
    test('leaves a tab that fits, pulls one back inside either end and puts one wider than the bounds at their left edge', () => {
        const bounds = { left: 10, right: 400 };
        expect(clampTabLeft(100, 128, bounds)).toBe(100);
        expect(clampTabLeft(-20, 128, bounds)).toBe(10);
        expect(clampTabLeft(390, 128, bounds)).toBe(272);
        expect(clampTabLeft(50, 500, bounds)).toBe(10);
    });
});
