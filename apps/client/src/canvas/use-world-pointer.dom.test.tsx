import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { act, Profiler, useRef } from 'react';
import { PortHints } from '@/canvas/PortHints';
import { ResizeHandles } from '@/canvas/ResizeHandles';
import { useWorldPointer } from '@/canvas/use-world-pointer';
import { defaultCanvases, useCanvasStore } from '@/state/canvas';
import { CellViewContext } from '@/state/workspace-stores';
import { mount, type Mounted } from '../../testing/dom';

let page: Mounted | null = null;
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

afterEach(async () => {
    await page?.unmount();
    page = null;
    defaultCanvases.release(VIEW_ID);
});

async function flushFrame(): Promise<void> {
    await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
    });
}

describe('unified world pointer and pointer consumers', () => {
    test('shares one pointermove listener and one rect read per frame across multiple subscribers, and respects enabled', async () => {
        const store = setupCanvas();
        const points: Record<string, { x: number; y: number } | null> = {};
        const renders = { a: 0, b: 0, c: 0 };

        function Consumer({ name, rootRef, enabled = true }: { name: 'a' | 'b' | 'c'; rootRef: React.RefObject<HTMLDivElement | null>; enabled?: boolean }) {
            renders[name]++;
            points[name] = useWorldPointer(rootRef, enabled);

            return null;
        }

        function Harness({ cEnabled }: { cEnabled: boolean }) {
            const rootRef = useRef<HTMLDivElement>(null);

            return (
                <CellViewContext value={VIEW_ID}>
                    <div ref={rootRef} data-surface-root>
                        <Consumer name="a" rootRef={rootRef} />
                        <Consumer name="b" rootRef={rootRef} />
                        <Consumer name="c" rootRef={rootRef} enabled={cEnabled} />
                    </div>
                </CellViewContext>
            );
        }

        page = mount();
        const addSpy = spyOn(HTMLElement.prototype, 'addEventListener');
        await page.render(<Harness cEnabled={true} />);

        const root = page.host.querySelector<HTMLDivElement>('[data-surface-root]')!;
        const moveRegistrations = addSpy.mock.calls.filter(([type]) => type === 'pointermove');
        addSpy.mockRestore();

        expect(moveRegistrations).toHaveLength(1);

        const rectSpy = spyOn(root, 'getBoundingClientRect').mockReturnValue({
            left: 20,
            top: 10,
            right: 1220,
            bottom: 810,
            width: 1200,
            height: 800,
            x: 20,
            y: 10,
            toJSON: () => ({})
        });

        await act(async () => {
            root.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 50, clientY: 40 }));
            root.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 120, clientY: 90 }));
        });
        await flushFrame();

        expect(rectSpy).toHaveBeenCalledTimes(1);
        expect(points.a).toEqual({ x: 100, y: 80 });
        expect(points.b).toEqual({ x: 100, y: 80 });
        expect(points.c).toEqual({ x: 100, y: 80 });

        // Disabling consumer C stops its updates while A and B keep tracking.
        await page.render(<Harness cEnabled={false} />);
        const cRendersBefore = renders.c;

        await act(async () => {
            root.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 220, clientY: 190 }));
        });
        await flushFrame();

        expect(points.a).toEqual({ x: 200, y: 180 });
        expect(points.c).toBeNull();
        expect(renders.c).toBe(cRendersBefore);
        expect(store.getState().camera.zoom).toBe(1);
    });

    test('PortHints and ResizeHandles stay idle on zoom when quiet or outside, and ResizeHandles keeps its path element across zoom', async () => {
        const store = setupCanvas();
        let portRenders = 0;
        let handleRenders = 0;

        function Harness() {
            const rootRef = useRef<HTMLDivElement>(null);
            // Ensures the store context resolves cleanly.
            useCanvasStore();

            return (
                <div ref={rootRef} data-surface-root>
                    <Profiler id="ports" onRender={() => portRenders++}>
                        <PortHints rootRef={rootRef} />
                    </Profiler>
                    <Profiler id="handles" onRender={() => handleRenders++}>
                        <ResizeHandles rootRef={rootRef} />
                    </Profiler>
                </div>
            );
        }

        page = mount();
        await page.render(
            <CellViewContext value={VIEW_ID}>
                <Harness />
            </CellViewContext>
        );

        const portsBefore = portRenders;
        const handlesBefore = handleRenders;

        // Pointer is outside (point === null): zooming must not re-render either overlay.
        await act(async () => {
            store.getState().setCamera({ x: 0, y: 0, zoom: 1.5 });
            store.getState().setCamera({ x: 0, y: 0, zoom: 2 });
        });

        expect(portRenders).toBe(portsBefore);
        expect(handleRenders).toBe(handlesBefore);

        // Move pointer near the right edge of n1 (x=400, y=140) so a resize handle renders.
        const root = page.host.querySelector<HTMLDivElement>('[data-surface-root]')!;
        spyOn(root, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            top: 0,
            right: 1200,
            bottom: 800,
            width: 1200,
            height: 800,
            x: 0,
            y: 0,
            toJSON: () => ({})
        });

        await act(async () => {
            store.getState().setCamera({ x: 0, y: 0, zoom: 1 });
            root.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 406, clientY: 140 }));
        });
        await flushFrame();

        const pathBefore = root.querySelector('svg path');
        expect(pathBefore).not.toBeNull();

        // Zooming updates the handle stroke in place without recreating the SVG path element.
        await act(async () => {
            store.getState().setCamera({ x: 0, y: 0, zoom: 1.25 });
        });

        expect(root.querySelector('svg path')).toBe(pathBefore);

        // Going quiet (dragging a node) stops zoom re-renders on both overlays.
        await act(async () => {
            store.getState().setGesturing(true);
        });
        const quietPortRenders = portRenders;
        const quietHandleRenders = handleRenders;

        await act(async () => {
            store.getState().setCamera({ x: 0, y: 0, zoom: 1.75 });
            store.getState().setCamera({ x: 0, y: 0, zoom: 2.25 });
        });

        expect(portRenders).toBe(quietPortRenders);
        expect(handleRenders).toBe(quietHandleRenders);
    });
});
