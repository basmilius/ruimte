import { describe, expect, test } from 'bun:test';
import { menuPointFor } from '@/browser/menu-point';

// A sidebar 320px wide, and a frame header plus a browser toolbar over the page.
const HOST = { left: 320, top: 84 };

describe('menuPointFor', () => {
    test('a node on the canvas at zoom 1 measures the point from the corner of the page', () => {
        expect(menuPointFor({ x: 520, y: 284 }, HOST, 1)).toEqual({ x: 200, y: 200 });
    });

    test('the same node at zoom 0.5 counts every window pixel as two of the page', () => {
        expect(menuPointFor({ x: 420, y: 134 }, HOST, 0.5)).toEqual({ x: 200, y: 100 });
    });

    test('a host that has no width yet counts as unscaled', () => {
        expect(menuPointFor({ x: 420, y: 134 }, HOST, 0)).toEqual({ x: 100, y: 50 });
    });
});
