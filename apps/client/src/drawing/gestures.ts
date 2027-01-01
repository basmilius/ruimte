import { boundsOfElements, drawnBoundsOfElements, LINE_HEIGHT, resizeRect, scaleElement, type ResizeHandle } from '@adecore/drawing';
import { centerOf, rectFromPoints, rotatePoint, type Point, type Rect } from '@adecore/utils/geometry';
import { DRAWING_TEXT_SIZE_MAX, DRAWING_TEXT_SIZE_MIN, type DrawingElement } from '@ruimte/contracts';
import { fitTextBox } from '@/canvas-model/drawing-measure';
import { snapPoint as snapPointToGrid } from '@/canvas-model/math';
import { isWritten, type DrawingStyle, type DrawingTool } from '@/state/drawing';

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

/* An element that was given another box in the frame turned around `pivot`, moved to where that frame shows it: it turns around its own center. */
function heldInFrame(element: DrawingElement, pivot: Point): DrawingElement {
    if (!element.angle) {
        return element;
    }

    const center = centerOf(element);
    const shown = rotatePoint(center, pivot, element.angle);

    return { ...element, x: element.x + shown.x - center.x, y: element.y + shown.y - center.y };
}

/*
 * One of several elements scaled from one upright box to another. A turned one would skew, which no element
 * can, so each of its own sides grows by as much as the drag stretches the direction it runs in.
 */
function scaledInGroup(element: DrawingElement, from: Rect, to: Rect): DrawingElement {
    const box = boundsOfElements([element]);

    if (!element.angle || box === null) {
        return uprightElement(scaleElement(element, from, to));
    }

    const scaleX = from.w === 0 ? 1 : to.w / from.w;
    const scaleY = from.h === 0 ? 1 : to.h / from.h;
    const cos = Math.cos(element.angle);
    const sin = Math.sin(element.angle);
    const center = centerOf(box);
    const w = box.w * Math.hypot(scaleX * cos, scaleY * sin) * (scaleX < 0 ? -1 : 1);
    const h = box.h * Math.hypot(scaleX * sin, scaleY * cos) * (scaleY < 0 ? -1 : 1);
    const x = to.x + (center.x - from.x) * scaleX - w / 2;
    const y = to.y + (center.y - from.y) * scaleY - h / 2;

    // A mirror image turns the other way.
    return { ...uprightElement(scaleElement(element, box, { x, y, w, h })), angle: scaleX * scaleY < 0 ? -element.angle : element.angle };
}

/*
 * The frame around a selection, which its handles stand on and `resizeElements` starts from. One element keeps
 * its own box, which the overlay turns along with it; several get an upright box around them as they are drawn.
 */
export function selectionFrame(elements: readonly DrawingElement[]): Rect | null {
    return elements.length === 1 ? boundsOfElements(elements) : drawnBoundsOfElements(elements);
}

/* The selected elements once `handle` of their `selectionFrame`, `from`, is dragged to `point`. */
export function resizeElements(elements: readonly DrawingElement[], from: Rect, handle: ResizeHandle, point: Point, aspect: boolean): DrawingElement[] {
    const alone = elements.length === 1;
    const pivot = centerOf(from);
    // The box of one element turns along with it, so its handles are dragged in the frame of that element.
    const angle = alone ? (elements[0]!.angle ?? 0) : 0;
    const to = resizeRect(from, handle, rotatePoint(point, pivot, -angle), aspect);
    // A note dragged by a corner scales what it says along with the paper; every other
    // handle only makes the box wider or taller, and the wrapped lines follow.
    const corner = handle.length === 2;
    const factor = from.w === 0 ? 1 : Math.abs(to.w / from.w);

    return elements.map((element) => {
        const scaled = alone ? uprightElement(scaleElement(element, from, to)) : scaledInGroup(element, from, to);
        const grown = scaled.kind === 'note' && corner ? { ...scaled, size: scaledTextSize(scaled.size, factor) } : scaled;
        const fitted = isWritten(grown) ? { ...grown, ...fitTextBox(grown) } : grown;

        return heldInFrame(fitted, alone ? pivot : centerOf(scaled));
    });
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
