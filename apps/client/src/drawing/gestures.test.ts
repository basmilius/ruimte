import { describe, expect, test } from 'bun:test';
import { elementAt, scaleElement } from '@adecore/drawing';
import { centerOf, rotatePoint, type Point } from '@adecore/utils/geometry';
import { DrawingElementSchema, type DrawingElement } from '@ruimte/contracts';
import { DEFAULT_STYLE } from '@/state/drawing';
import {
    constrainAngle,
    lineElement,
    resizeElements,
    selectionFrame,
    settleStroke,
    shapeElement,
    shapeRect,
    snapPoint,
    textElement,
    uprightElement
} from './gestures';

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

describe('resizing turned elements', () => {
    const box = (id: string, rect: { x: number; y: number; w: number; h: number }, angle?: number): DrawingElement => ({
        ...shapeElement('rect', rect, DEFAULT_STYLE, id, 1)!,
        ...(angle === undefined ? {} : { angle })
    });

    /* Where a point of the element's box, given as a share of its sides, is on screen. */
    const shown = (element: DrawingElement, x: number, y: number): Point =>
        rotatePoint({ x: element.x + element.w * x, y: element.y + element.h * y }, centerOf(element), element.angle ?? 0);

    const expectAt = (point: Point, expected: Point): void => {
        expect(point.x).toBeCloseTo(expected.x);
        expect(point.y).toBeCloseTo(expected.y);
    };

    const turned = box('el-1', { x: 100, y: 100, w: 200, h: 100 }, Math.PI / 6);

    test('a handle that has not moved yet changes nothing', () => {
        const [same] = resizeElements([turned], turned, 'se', shown(turned, 1, 1), false);

        expect([same!.w, same!.h]).toEqual([expect.closeTo(200), expect.closeTo(100)]);
        expectAt(same!, turned);
    });

    test('a corner lands on the point it is dragged to, and the corner across from it stays', () => {
        const target = { x: 400, y: 360 };
        const [resized] = resizeElements([turned], turned, 'se', target, false);

        expectAt(shown(resized!, 1, 1), target);
        expectAt(shown(resized!, 0, 0), shown(turned, 0, 0));
    });

    test('Shift keeps the proportions, with the corner across still in place', () => {
        const [resized] = resizeElements([turned], turned, 'nw', { x: -100, y: 0 }, true);

        expect(resized!.w / resized!.h).toBeCloseTo(2);
        expectAt(shown(resized!, 1, 1), shown(turned, 1, 1));
    });

    test('a side dragged past the one across from it mirrors the box over that side', () => {
        const target = rotatePoint({ x: 50, y: 150 }, centerOf(turned), Math.PI / 6);
        const [mirrored] = resizeElements([turned], turned, 'e', target, false);

        expect([mirrored!.w, mirrored!.h]).toEqual([expect.closeTo(50), expect.closeTo(100)]);
        expectAt(shown(mirrored!, 1, 0.5), shown(turned, 0, 0.5));
        expectAt(shown(mirrored!, 0, 0.5), target);
    });

    test('among several, a shape on its side grows in the direction of the drag', () => {
        const upright = box('el-1', { x: 0, y: 0, w: 100, h: 100 });
        const onItsSide = box('el-2', { x: 200, y: 0, w: 100, h: 40 }, Math.PI / 2);
        const [first, second] = resizeElements([upright, onItsSide], { x: 0, y: 0, w: 300, h: 100 }, 'e', { x: 600, y: 50 }, false);

        expect(first).toMatchObject({ x: 0, y: 0, w: 200, h: 100 });
        // Twice as wide on screen, which is its own height.
        expect([second!.w, second!.h]).toEqual([expect.closeTo(100), expect.closeTo(80)]);
        expectAt(centerOf(second!), { x: 500, y: 20 });
    });

    test('several with a turned one among them stay inside their frame, whose corner follows the drag', () => {
        const elements = [box('el-2', { x: 0, y: 0, w: 100, h: 100 }), turned];
        const frame = selectionFrame(elements)!;
        // The corners of the turned box, drawn around (200, 150).
        expect(frame.x + frame.w).toBeCloseTo(200 + 100 * Math.cos(Math.PI / 6) + 50 * Math.sin(Math.PI / 6));
        expect(frame.y + frame.h).toBeCloseTo(150 + 100 * Math.sin(Math.PI / 6) + 50 * Math.cos(Math.PI / 6));

        const corner = { x: frame.w * 2, y: frame.h * 2 };
        const resized = selectionFrame(resizeElements(elements, frame, 'se', corner, true))!;

        expectAt(resized, frame);
        expectAt({ x: resized.x + resized.w, y: resized.y + resized.h }, corner);
    });

    test('among several, a turned line ends where its mirror image does', () => {
        const line = { ...lineElement('line', { x: 200, y: 0 }, { x: 300, y: 40 }, DEFAULT_STYLE, 'el-2', 1), angle: Math.PI / 6 };
        const end = (element: DrawingElement, index: number): Point => {
            const [x, y] = element.kind === 'line' ? element.points[index]! : [0, 0];

            return rotatePoint({ x: element.x + x, y: element.y + y }, centerOf(element), element.angle ?? 0);
        };
        const bounds = { x: 0, y: 0, w: 300, h: 100 };
        const [, mirrored] = resizeElements([box('el-1', { x: 0, y: 0, w: 100, h: 100 }), line], bounds, 'e', { x: -300, y: 50 }, false);

        expectAt(end(mirrored!, 0), { x: -end(line, 0).x, y: end(line, 0).y });
        expectAt(end(mirrored!, 1), { x: -end(line, 1).x, y: end(line, 1).y });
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
