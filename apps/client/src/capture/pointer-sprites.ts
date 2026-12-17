/*
 * The pointer a recording draws itself when the frames do not already show Chromium's own. Three
 * shapes are enough to read a clip: the arrow, the hand over a link and the bar over text. The names are
 * Chromium's cursor types as Electron's `cursor-changed` gives them, where `pointer` is the arrow and
 * `hand` the hand (CSS calls the hand `pointer`).
 *
 * A sprite is drawn into the video, not on screen, so it has the fixed black and white of a system
 * pointer instead of a theme's colors.
 */

export type PointerSprite = 'arrow' | 'hand' | 'text';

export type PointerContext = Pick<
    OffscreenCanvasRenderingContext2D,
    | 'save'
    | 'restore'
    | 'translate'
    | 'scale'
    | 'beginPath'
    | 'moveTo'
    | 'lineTo'
    | 'closePath'
    | 'fill'
    | 'stroke'
    | 'arc'
    | 'fillStyle'
    | 'strokeStyle'
    | 'lineWidth'
    | 'lineJoin'
    | 'lineCap'
>;

type Point = readonly [number, number];

const FILL = '#000000';
const OUTLINE = '#ffffff';
// A press shows as a soft disc under the tip, so a click reads in the clip.
const PRESSED = 'rgba(0, 0, 0, 0.2)';
const PRESSED_RADIUS = 11;

/* In CSS pixels, with the hot spot at 0,0. */
const ARROW: readonly Point[] = [
    [0, 0],
    [0, 16],
    [4, 12.5],
    [7, 18.5],
    [9.5, 17.5],
    [6.5, 11.5],
    [11.5, 11.5]
];

const HAND: readonly Point[] = [
    [-1.5, 1.5],
    [0, 0],
    [1.5, 1.5],
    [1.5, 8],
    [3.5, 7.5],
    [5.5, 8],
    [7.5, 8.5],
    [9, 9.5],
    [9, 16],
    [7, 20],
    [-0.5, 20],
    [-4, 15],
    [-6, 11],
    [-5, 9.5],
    [-3, 10],
    [-1.5, 12]
];

/* The bar is three strokes: the stem and its two serifs. */
const TEXT_BAR: readonly (readonly Point[])[] = [
    [
        [0, -8.5],
        [0, 8.5]
    ],
    [
        [-3, -8.5],
        [3, -8.5]
    ],
    [
        [-3, 8.5],
        [3, 8.5]
    ]
];

const HANDS = new Set(['hand', 'grab', 'grabbing']);
const TEXTS = new Set(['text', 'vertical-text']);

/* Every shape other than the hand and the bar is drawn as the arrow. */
export function pointerSprite(cursor: string): PointerSprite {
    if (HANDS.has(cursor)) {
        return 'hand';
    }
    if (TEXTS.has(cursor)) {
        return 'text';
    }
    return 'arrow';
}

function trace(context: PointerContext, points: readonly Point[], close: boolean): void {
    context.beginPath();
    points.forEach(([x, y], index) => {
        if (index === 0) {
            context.moveTo(x, y);
        } else {
            context.lineTo(x, y);
        }
    });
    if (close) {
        context.closePath();
    }
}

/*
 * Draws the pointer with its hot spot at `x`, `y` in frame pixels; `scale` is frame pixels per CSS
 * pixel of the source, so the pointer keeps its size against the page.
 */
export function drawPointer(context: PointerContext, cursor: string, x: number, y: number, scale: number, pressed: boolean): void {
    const sprite = pointerSprite(cursor);
    context.save();
    context.translate(x, y);
    context.scale(scale, scale);
    if (pressed) {
        context.beginPath();
        context.arc(0, 0, PRESSED_RADIUS, 0, Math.PI * 2);
        context.fillStyle = PRESSED;
        context.fill();
    }
    context.lineJoin = 'round';
    context.lineCap = 'round';
    if (sprite === 'text') {
        for (const stroke of TEXT_BAR) {
            trace(context, stroke, false);
            context.strokeStyle = OUTLINE;
            context.lineWidth = 3.5;
            context.stroke();
        }
        for (const stroke of TEXT_BAR) {
            trace(context, stroke, false);
            context.strokeStyle = FILL;
            context.lineWidth = 1.5;
            context.stroke();
        }
    } else {
        trace(context, sprite === 'hand' ? HAND : ARROW, true);
        // The outline is stroked first and the fill laid over its inner half, so the white stays outside.
        context.strokeStyle = OUTLINE;
        context.lineWidth = 2.5;
        context.stroke();
        context.fillStyle = FILL;
        context.fill();
    }
    context.restore();
}
