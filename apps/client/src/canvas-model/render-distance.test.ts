import { describe, expect, test } from 'bun:test';
import { renderDistanceFrom, rendersAtZoom } from '@/canvas-model/render-distance';

describe('render distance', () => {
    test.each([
        ['standard', 0.4, true],
        ['standard', 0.39, false],
        ['far', 0.2, true],
        ['far', 0.19, false],
        ['unlimited', 0.1, true]
    ] as const)('%s draws live at zoom %d: %p', (distance, zoom, live) => {
        expect(rendersAtZoom(distance, zoom)).toBe(live);
    });

    test('an unknown or missing value reads as standard', () => {
        expect(renderDistanceFrom(undefined)).toBe('standard');
        expect(renderDistanceFrom('near')).toBe('standard');
        expect(renderDistanceFrom(0.2)).toBe('standard');
        expect(renderDistanceFrom('far')).toBe('far');
    });
});
