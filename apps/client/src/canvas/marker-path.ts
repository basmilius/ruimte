import type { Point } from '@/canvas-model/math';

/*
 * What a line wears where it meets a node. A line reads one way, which is its whole meaning, and the
 * marker is the only thing on screen that says which way: an end that reads gets a dot or a shape
 * aimed into it, an end that only gives gets a point, small enough to tell apart from a dot but enough
 * to show the line starts at the node across the gap.
 */
export type MarkerShape = 'dot' | 'point' | 'chevron';

const DOT_RADIUS = 5;

/* Filled and stroked like the line, so it shows 6 across: just heavier than a 2 wide line. */
const POINT_RADIUS = 2;

/* How far back along the line the arms of a chevron sit, and how far out to either side of it. */
const CHEVRON_BACK = 6;
const CHEVRON_SIDE = 6;

/* Two decimals: the float noise past that is not a pixel. */
function round(value: number): number {
    return Math.round(value * 100) / 100;
}

/* Two half circles: an arc taken twice is the only way to write a whole one as a path. */
function circle(corner: (back: number, side: number) => string, radius: number): string {
    return `M ${corner(-radius, 0)} A ${radius} ${radius} 0 1 0 ${corner(radius, 0)} A ${radius} ${radius} 0 1 0 ${corner(-radius, 0)} Z`;
}

/*
 * The path of a marker at `at`, with `out` a unit vector pointing away from the node it belongs to, so
 * a shape with a point aims back into that node.
 */
export function markerPath(shape: MarkerShape, at: Point, out: Point): string {
    const aside = { x: -out.y, y: out.x };
    // A corner of a marker, so far back along the direction it points and so far out to its side.
    const corner = (back: number, side: number): string => `${round(at.x + out.x * back + aside.x * side)} ${round(at.y + out.y * back + aside.y * side)}`;
    switch (shape) {
        case 'dot':
            return circle(corner, DOT_RADIUS);
        case 'point':
            return circle(corner, POINT_RADIUS);
        case 'chevron':
            return `M ${corner(CHEVRON_BACK, CHEVRON_SIDE)} L ${corner(0, 0)} L ${corner(CHEVRON_BACK, -CHEVRON_SIDE)}`;
    }
}
