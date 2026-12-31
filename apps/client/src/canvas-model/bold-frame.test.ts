import { expect, test } from 'bun:test';
import { BOLD_FRAME_INSETS_PX, BOLD_FRAME_PX, BOLD_RING_GAPS_PX, boldFrameOver, boldFrameStep } from './bold-frame';
import { ZOOM_MIN } from './math';

const STYLES = await Bun.file(new URL('../styles.css', import.meta.url)).text();

const BORDER = Number(/\.node-bold \{\s+border-width: (\d+)px;/.exec(STYLES)![1]);

/* What each step adds inside the node, as `styles.css` clips the content. */
function widthAt(zoom: number): number {
    const step = boldFrameStep(zoom);
    const inward = new RegExp(`\\[data-frame-step='${step}'\\] > \\.node-bold > \\[data-node-body\\] \\{\\s+clip-path: inset\\(0 (\\d+)px`).exec(STYLES);

    return BORDER + (inward === null ? 0 : Number(inward[1]));
}

test('the frame takes the place of the 1px border and stands out the rest, with room before the ring', () => {
    expect(BORDER).toBe(BOLD_FRAME_PX + 1);
    expect(STYLES).toContain(`.node-bold.node-selected {\n        outline-offset: ${BOLD_RING_GAPS_PX[0]}px;`);
});

test('a live page and the hole in one stand by what the styles draw at every step', () => {
    for (const step of [1, 2, 3, 4]) {
        expect(STYLES).toContain(`[data-frame-step='${step}'] > .node-bold > [data-node-body] {\n        clip-path: inset(0 ${BOLD_FRAME_INSETS_PX[step]}px`);
        expect(STYLES).toContain(`[data-frame-step='${step}'] > .node-bold > [data-node-strip] {\n        clip-path: inset(0 ${BOLD_FRAME_INSETS_PX[step]}px)`);
        const ring = new RegExp(`\\[data-frame-step='${step}'\\] > \\.node-bold\\.node-selected \\{\\s+outline-offset: (\\d+)px`).exec(STYLES);
        expect(ring === null ? BOLD_RING_GAPS_PX[0] : Number(ring[1])).toBe(BOLD_RING_GAPS_PX[step]!);
    }
});

test('a live page leaves the frame its sides and its bottom once it grows inward', () => {
    expect(boldFrameOver(400, 300, 1)).toEqual([]);
    expect(boldFrameOver(400, 300, 0.2)).toEqual([
        { x: 0, y: 0, w: 10, h: 300 },
        { x: 390, y: 0, w: 10, h: 300 },
        { x: 0, y: 290, w: 400, h: 10 }
    ]);
});

test('the frame is 4px up close and stays about as thick on screen however far a canvas is zoomed out', () => {
    expect(widthAt(1)).toBe(4);
    expect(widthAt(2)).toBe(4);

    for (let zoom = ZOOM_MIN; zoom < 0.6; zoom += 0.01) {
        expect(widthAt(zoom) * zoom).toBeGreaterThanOrEqual(1.95);
        expect(widthAt(zoom) * zoom).toBeLessThanOrEqual(3.25);
    }
});
