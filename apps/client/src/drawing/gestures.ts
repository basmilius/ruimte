import { LINE_HEIGHT } from '@adecore/drawing';
import { rectFromPoints, type Point, type Rect } from '@adecore/utils/geometry';
import { DRAWING_TEXT_SIZE_MAX, DRAWING_TEXT_SIZE_MIN, type DrawingElement } from '@ruimte/contracts';
import { snapPoint as snapPointToGrid } from '@/canvas-model/math';
import type { DrawingStyle, DrawingTool } from '@/state/drawing';

export const DEFAULT_SHAPE = { w: 160, h: 96 };

export const DEFAULT_NOTE = { w: 180, h: 180 };

/* Under this many world units a drag is a click, whatever the hand did. */
export const DRAG_THRESHOLD = 3;

const ANGLE_STEP = Math.PI / 12;

export function snapPoint(point: Point, snap: boolean): Point {
    return snap ? snapPointToGrid(point) : point;
}

export function shapeRect(start: Point, current: Point, options: { square?: boolean; fromCenter?: boolean } = {}): Rect {
    let dx = current.x - start.x;
    let dy = current.y - start.y;
    if (options.square) {
        const side = Math.max(Math.abs(dx), Math.abs(dy));
        dx = Math.sign(dx || 1) * side;
        dy = Math.sign(dy || 1) * side;
    }
    if (options.fromCenter) {
        return { x: start.x - Math.abs(dx), y: start.y - Math.abs(dy), w: Math.abs(dx) * 2, h: Math.abs(dy) * 2 };
    }
    return { x: Math.min(start.x, start.x + dx), y: Math.min(start.y, start.y + dy), w: Math.abs(dx), h: Math.abs(dy) };
}

export function constrainAngle(start: Point, current: Point): Point {
    const dx = current.x - start.x;
    const dy = current.y - start.y;
    const angle = Math.round(Math.atan2(dy, dx) / ANGLE_STEP) * ANGLE_STEP;
    const length = Math.hypot(dx, dy);
    return { x: start.x + Math.cos(angle) * length, y: start.y + Math.sin(angle) * length };
}

function styleFields(style: DrawingStyle): Pick<DrawingElement, 'stroke' | 'strokeWidth' | 'strokeStyle' | 'fill' | 'fillColor' | 'roughness'> {
    return {
        stroke: style.stroke,
        strokeWidth: style.strokeWidth,
        strokeStyle: style.strokeStyle,
        fill: style.fill,
        fillColor: style.fillColor,
        roughness: style.roughness
    };
}

export function shapeElement(tool: DrawingTool, rect: Rect, style: DrawingStyle, id: string, seed: number): DrawingElement | null {
    const base = { id, seed, ...rect, ...styleFields(style) };
    switch (tool) {
        case 'rect':
            return { kind: 'rect', ...base };
        case 'diamond':
            return { kind: 'diamond', ...base };
        case 'ellipse':
            return { kind: 'ellipse', ...base };
        case 'note':
            return noteElement(rect, style, id, seed);
        default:
            return null;
    }
}

export function noteElement(rect: Rect, style: DrawingStyle, id: string, seed: number): DrawingElement & { kind: 'note' } {
    return {
        kind: 'note',
        id,
        seed,
        ...rect,
        stroke: style.stroke,
        strokeWidth: style.strokeWidth,
        strokeStyle: style.strokeStyle,
        roughness: style.roughness,
        fill: 'solid',
        fillColor: style.noteColor,
        text: '',
        size: style.textSize,
        font: style.font,
        align: style.align
    };
}

export function lineElement(tool: 'line' | 'arrow', from: Point, to: Point, style: DrawingStyle, id: string, seed: number): DrawingElement {
    return {
        kind: 'line',
        id,
        seed,
        x: from.x,
        y: from.y,
        w: to.x - from.x,
        h: to.y - from.y,
        ...styleFields(style),
        // No fill on a line, whatever the style panel holds for shapes.
        fill: 'none',
        points: [
            [0, 0],
            [to.x - from.x, to.y - from.y]
        ],
        ...(tool === 'arrow' ? { arrowEnd: true } : {})
    };
}

export function textElement(at: Point, style: DrawingStyle, id: string, seed: number): DrawingElement & { kind: 'text' } {
    return {
        kind: 'text',
        id,
        seed,
        x: at.x,
        y: at.y,
        w: DEFAULT_SHAPE.w,
        h: Math.round(style.textSize * LINE_HEIGHT),
        stroke: style.stroke,
        strokeWidth: style.strokeWidth,
        text: '',
        size: style.textSize,
        font: style.font,
        align: style.align
    };
}

/*
 * What the words on a note come to when the paper is dragged by a corner: they keep their share of
 * it, so a note pulled twice as wide reads the same, only bigger.
 */
export function scaledTextSize(size: number, factor: number): number {
    return Math.min(DRAWING_TEXT_SIZE_MAX, Math.max(DRAWING_TEXT_SIZE_MIN, Math.round(size * factor)));
}

/*
 * A handle dragged past the side across from it leaves a box with negative sides, which no point is
 * inside of. A line and a stroke keep theirs, since their points run the same way.
 */
export function uprightElement(element: DrawingElement): DrawingElement {
    if (element.kind === 'line' || element.kind === 'freehand') {
        return element;
    }

    return { ...element, ...rectFromPoints(element, { x: element.x + element.w, y: element.y + element.h }) };
}

export function settleStroke(element: DrawingElement & { kind: 'freehand' }): DrawingElement {
    const xs = element.points.map(([x]) => x);
    const ys = element.points.map(([, y]) => y);
    const left = Math.min(...xs);
    const top = Math.min(...ys);
    const round = (value: number): number => Math.round(value * 10) / 10;
    return {
        ...element,
        x: element.x + left,
        y: element.y + top,
        w: Math.max(...xs) - left,
        h: Math.max(...ys) - top,
        // A mouse leaves no pressure, and an undefined third number is a null once the point is
        // JSON on the wire, which is not a number the schema will take.
        points: element.points.map(
            ([x, y, pressure]) =>
                (pressure === undefined ? [round(x - left), round(y - top)] : [round(x - left), round(y - top), pressure]) as [number, number, number?]
        )
    };
}
