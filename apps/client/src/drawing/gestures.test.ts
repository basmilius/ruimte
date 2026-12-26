import { describe, expect, test } from 'bun:test';
import { elementAt, scaleElement } from '@adecore/drawing';
import { DrawingElementSchema } from '@ruimte/contracts';
import { DEFAULT_STYLE } from '@/state/drawing';
import { constrainAngle, lineElement, settleStroke, shapeElement, shapeRect, snapPoint, textElement, uprightElement } from './gestures';

describe('drawing a shape', () => {
    test('a drag in any direction gives a box with positive sides', () => {
        expect(shapeRect({ x: 100, y: 100 }, { x: 40, y: 60 })).toEqual({ x: 40, y: 60, w: 60, h: 40 });
    });

    test('Shift makes it square and Alt grows it from where the drag started', () => {
        expect(shapeRect({ x: 0, y: 0 }, { x: 100, y: 40 }, { square: true })).toEqual({ x: 0, y: 0, w: 100, h: 100 });
        expect(shapeRect({ x: 0, y: 0 }, { x: 50, y: 30 }, { fromCenter: true })).toEqual({ x: -50, y: -30, w: 100, h: 60 });
    });

    test('the grid catches a point only when snapping is on', () => {
        expect(snapPoint({ x: 11, y: 20 }, true)).toEqual({ x: 8, y: 24 });
        expect(snapPoint({ x: 11, y: 20 }, false)).toEqual({ x: 11, y: 20 });
    });

    test('a shape carries the style that is up, and an unknown tool makes nothing', () => {
        const style = { ...DEFAULT_STYLE, stroke: 'red' as const, fill: 'hachure' as const };
        expect(shapeElement('diamond', { x: 0, y: 0, w: 10, h: 10 }, style, 'el-1', 3)).toMatchObject({
            kind: 'diamond',
            stroke: 'red',
            fill: 'hachure',
            seed: 3
        });
        expect(shapeElement('select', { x: 0, y: 0, w: 10, h: 10 }, style, 'el-1', 3)).toBeNull();
    });
});

describe('a shape turned inside out by a resize', () => {
    const rect = shapeElement('rect', { x: 0, y: 0, w: 200, h: 100 }, { ...DEFAULT_STYLE, fill: 'solid' }, 'el-1', 1)!;

    test('lands on its positive sides, where a click still finds it', () => {
        const turned = uprightElement(scaleElement(rect, rect, { x: 0, y: 0, w: -100, h: 100 }));

        expect(turned).toMatchObject({ x: -100, y: 0, w: 100, h: 100 });
        expect(elementAt([turned], { x: -50, y: 50 }, 1)?.id).toBe('el-1');
    });

    test('leaves a line alone, whose points run the way its sides do', () => {
        const line = lineElement('arrow', { x: 100, y: 0 }, { x: 40, y: 20 }, DEFAULT_STYLE, 'el-2', 1);

        expect(uprightElement(line)).toBe(line);
    });
});

describe('lines and text', () => {
    test('a text is aligned the way the style says', () => {
        expect(textElement({ x: 0, y: 0 }, { ...DEFAULT_STYLE, align: 'center' }, 'el-1', 1)).toMatchObject({ align: 'center' });
    });

    test('only the arrow tool puts a head on the line', () => {
        expect(lineElement('arrow', { x: 0, y: 0 }, { x: 10, y: 0 }, DEFAULT_STYLE, 'el-1', 1)).toMatchObject({ arrowEnd: true });
        expect(lineElement('line', { x: 0, y: 0 }, { x: 10, y: 0 }, DEFAULT_STYLE, 'el-1', 1)).not.toHaveProperty('arrowEnd');
    });

    test('Shift holds a line to whole steps of fifteen degrees', () => {
        const held = constrainAngle({ x: 0, y: 0 }, { x: 100, y: 10 });
        expect(Math.atan2(held.y, held.x)).toBeCloseTo(0, 5);
    });
});

describe('settling a stroke', () => {
    test('the points move into the element and the box wraps them, rounded to a tenth', () => {
        const settled = settleStroke({
            kind: 'freehand',
            id: 'el-1',
            seed: 1,
            x: 100,
            y: 100,
            w: 0,
            h: 0,
            stroke: 'ink',
            strokeWidth: 2,
            points: [
                [0, 0],
                [-10.06, 20.04],
                [5, 40]
            ]
        });
        expect(settled).toMatchObject({ x: 89.94, y: 100 });
        expect(settled.kind === 'freehand' && settled.points).toEqual([
            [10.1, 0],
            [0, 20],
            [15.1, 40]
        ]);
        expect(settled.w).toBeCloseTo(15.06, 2);
        expect(settled.h).toBe(40);
    });

    test('a stroke drawn with a mouse survives the trip over the wire', () => {
        const settled = settleStroke({
            kind: 'freehand',
            id: 'el-1',
            seed: 1,
            x: 0,
            y: 0,
            w: 0,
            h: 0,
            stroke: 'ink',
            strokeWidth: 2,
            points: [
                [0, 0],
                [4, 8]
            ]
        });
        // JSON writes an absent pressure as null, which is not a number the schema takes.
        expect(DrawingElementSchema.safeParse(JSON.parse(JSON.stringify(settled))).success).toBe(true);
    });
});
