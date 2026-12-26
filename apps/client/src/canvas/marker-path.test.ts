import { describe, expect, test } from 'bun:test';
import { markerPath } from './marker-path';

const at = { x: 100, y: 50 };
/* A line leaving the right of a node: the marker there points right, away from it. */
const right = { x: 1, y: 0 };

describe('markerPath', () => {
    // A chevron has no Z: it is a stroke, not a shape.
    test.each([
        ['dot', 'a circle of radius 5', 'M 95 50 A 5 5 0 1 0 105 50 A 5 5 0 1 0 95 50 Z'],
        ['point', 'a circle of radius 2, smaller than a dot', 'M 98 50 A 2 2 0 1 0 102 50 A 2 2 0 1 0 98 50 Z'],
        ['chevron', 'an open V with its point on the end, opening away from the node', 'M 106 56 L 100 50 L 106 44']
    ] as const)('a %s is %s', (marker, _shape, path) => {
        expect(markerPath(marker, at, right)).toBe(path);
    });

    test('the direction turns the shape, so an end on top points down into its node', () => {
        expect(markerPath('chevron', { x: 0, y: 0 }, { x: 0, y: -1 })).toBe('M 6 -6 L 0 0 L -6 -6');
        expect(markerPath('chevron', { x: 0, y: 0 }, { x: -1, y: 0 })).toBe('M -6 -6 L 0 0 L -6 6');
        expect(markerPath('chevron', { x: 0, y: 0 }, { x: 0, y: 1 })).toBe('M -6 6 L 0 0 L 6 6');
    });
});
