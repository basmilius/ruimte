import { expect, test } from 'bun:test';
import { BOLD_FRAME_PX, BOLD_RING_GAP_PX, boldFrameStep } from './bold-frame';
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
    expect(STYLES).toContain(`.node-bold.node-selected {\n        outline-offset: ${BOLD_RING_GAP_PX}px;`);
});

test('the frame is 4px up close and stays about as thick on screen however far a canvas is zoomed out', () => {
    expect(widthAt(1)).toBe(4);
    expect(widthAt(2)).toBe(4);

    for (let zoom = ZOOM_MIN; zoom < 0.6; zoom += 0.01) {
        expect(widthAt(zoom) * zoom).toBeGreaterThanOrEqual(1.95);
        expect(widthAt(zoom) * zoom).toBeLessThanOrEqual(3.25);
    }
});
