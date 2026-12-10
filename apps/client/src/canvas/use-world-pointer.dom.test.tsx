import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { act, Profiler, useRef } from 'react';
import { PortHints } from '@/canvas/PortHints';
import { ResizeHandles } from '@/canvas/ResizeHandles';
import { useWorldPointer } from '@/canvas/use-world-pointer';
import { defaultCanvases } from '@/state/canvas';
import { CellViewContext } from '@/state/workspace-stores';
import { mount, type Mounted } from '../../testing/dom';

let page: Mounted | null = null;
let frames = new Map<number, FrameRequestCallback>();
let requestSpy: Mock<typeof window.requestAnimationFrame>;
let cancelSpy: Mock<typeof window.cancelAnimationFrame>;
const VIEW_ID = 'world-pointer-test';

function setupCanvas() {
    const store = defaultCanvases.of(VIEW_ID);
    store.setState({
        viewport: { w: 1200, h: 800 },
        camera: { x: 0, y: 0, zoom: 1 },
        nodes: {
            n1: { id: 'n1', kind: 'note', title: 'One', body: '', x: 100, y: 100, w: 300, h: 200 }
        },
        order: ['n1']
    });

    return store;
}

/* The surface at the window's corner, or `left` and `top` away from it. */
function placeSurface(root: HTMLElement, left = 0, top = 0): Mock<() => DOMRect> {
    return spyOn(root, 'getBoundingClientRect').mockReturnValue({
        left,
        top,
        right: left + 1200,
        bottom: top + 800,
        width: 1200,
        height: 800,
        x: left,
        y: top,
        toJSON: () => ({})
    });
}

async function movePointer(root: HTMLElement, ...points: [x: number, y: number][]): Promise<void> {
    await act(async () => {
        for (const [clientX, clientY] of points) {
            root.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX, clientY }));
        }
    });
}

// The frame the pointer waits for, run by hand so no test waits on the screen's clock.
async function stepFrame(): Promise<void> {
    const due = [...frames.values()];
    frames.clear();

    await act(async () => {
        for (const callback of due) {
            callback(0);
        }
    });
}

function Overlays() {
    const rootRef = useRef<HTMLDivElement>(null);

    return (
        <div ref={rootRef} data-surface-root>
            <PortHints rootRef={rootRef} />
            <ResizeHandles rootRef={rootRef} />
        </div>
    );
}

async function renderOverlays(): Promise<HTMLDivElement> {
    page = mount();
    await page.render(
        <CellViewContext value={VIEW_ID}>
            <Overlays />
        </CellViewContext>
    );

    const root = page.host.querySelector<HTMLDivElement>('[data-surface-root]')!;
    placeSurface(root);

    return root;
}

beforeEach(() => {
    let next = 0;

    frames = new Map();
    requestSpy = spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
        frames.set(++next, callback);

        return next;
    });
    cancelSpy = spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
        frames.delete(id);
    });
});

afterEach(async () => {
    await page?.unmount();
    page = null;
    requestSpy.mockRestore();
    cancelSpy.mockRestore();
    defaultCanvases.release(VIEW_ID);
});

describe('the pointer on a canvas, shared by what lights up near it', () => {
    test('reads the surface once a frame for every consumer, and one that is off reads nothing and does not render', async () => {
        let offRenders = 0;

        setupCanvas();

        function Consumer({ name, rootRef, enabled = true }: { name: string; rootRef: React.RefObject<HTMLDivElement | null>; enabled?: boolean }) {
            const point = useWorldPointer(rootRef, enabled);

            return <output data-consumer={name}>{point === null ? 'away' : `${point.x},${point.y}`}</output>;
        }

        function Harness({ cEnabled }: { cEnabled: boolean }) {
            const rootRef = useRef<HTMLDivElement>(null);

            return (
                <CellViewContext value={VIEW_ID}>
                    <div ref={rootRef} data-surface-root>
                        <Consumer name="a" rootRef={rootRef} />
                        <Consumer name="b" rootRef={rootRef} />
                        <Profiler id="c" onRender={() => offRenders++}>
                            <Consumer name="c" rootRef={rootRef} enabled={cEnabled} />
                        </Profiler>
                    </div>
                </CellViewContext>
            );
        }

        page = mount();
        await page.render(<Harness cEnabled={true} />);

        const root = page.host.querySelector<HTMLDivElement>('[data-surface-root]')!;
        const rectSpy = placeSurface(root, 20, 10);
        const shown = (name: string): string | null => root.querySelector(`[data-consumer="${name}"]`)!.textContent;

        await movePointer(root, [50, 40], [120, 90]);
        await stepFrame();

        expect(rectSpy.mock.calls.length).toBeLessThanOrEqual(1);
        expect(shown('a')).toBe('100,80');
        expect(shown('b')).toBe('100,80');
        expect(shown('c')).toBe('100,80');

        await page.render(<Harness cEnabled={false} />);
        const offRendersBefore = offRenders;

        await movePointer(root, [220, 190]);
        await stepFrame();

        expect(shown('a')).toBe('200,180');
        expect(shown('c')).toBe('away');
        expect(offRenders).toBe(offRendersBefore);
    });

    test('a port comes back where the pointer rests once a gesture ends, without a move of the pointer', async () => {
        const store = setupCanvas();
        const root = await renderOverlays();

        await movePointer(root, [404, 200]);
        await stepFrame();

        expect(root.querySelectorAll('[data-port]')).toHaveLength(1);

        await act(async () => {
            store.getState().setGesturing(true);
        });

        expect(root.querySelectorAll('[data-port]')).toHaveLength(0);

        await act(async () => {
            store.getState().setGesturing(false);
        });

        expect(root.querySelectorAll('[data-port]')).toHaveLength(1);
    });

    test('no port comes back after a gesture during which the pointer left the canvas', async () => {
        const store = setupCanvas();
        const root = await renderOverlays();

        await movePointer(root, [404, 200]);
        await stepFrame();
        await act(async () => {
            store.getState().setGesturing(true);
            root.dispatchEvent(new PointerEvent('pointerleave'));
        });
        await act(async () => {
            store.getState().setGesturing(false);
        });

        expect(root.querySelectorAll('[data-port]')).toHaveLength(0);
    });

    test('port hints and resize handles do not render on a zoom while the pointer is away or a gesture runs', async () => {
        const store = setupCanvas();
        let renders = 0;

        page = mount();
        await page.render(
            <CellViewContext value={VIEW_ID}>
                <Profiler id="overlays" onRender={() => renders++}>
                    <Overlays />
                </Profiler>
            </CellViewContext>
        );

        const root = page.host.querySelector<HTMLDivElement>('[data-surface-root]')!;
        placeSurface(root);
        const awayRenders = renders;

        await act(async () => {
            store.getState().setCamera({ x: 0, y: 0, zoom: 1.5 });
            store.getState().setCamera({ x: 0, y: 0, zoom: 1 });
        });

        expect(renders).toBe(awayRenders);

        await movePointer(root, [406, 140]);
        await stepFrame();
        await act(async () => {
            store.getState().setGesturing(true);
        });
        const quietRenders = renders;

        await act(async () => {
            store.getState().setCamera({ x: 0, y: 0, zoom: 1.75 });
            store.getState().setCamera({ x: 0, y: 0, zoom: 2.25 });
        });

        expect(renders).toBe(quietRenders);
    });

    test('a resize handle under the pointer is drawn anew on a zoom step, so it jumps to its new size', async () => {
        const store = setupCanvas();
        const root = await renderOverlays();

        await movePointer(root, [406, 140]);
        await stepFrame();

        const before = root.querySelector('svg path');

        expect(before).not.toBeNull();

        await act(async () => {
            store.getState().setCamera({ x: 0, y: 0, zoom: 1.25 });
        });

        expect(root.querySelector('svg path')).not.toBeNull();
        expect(root.querySelector('svg path')).not.toBe(before);
    });
});
