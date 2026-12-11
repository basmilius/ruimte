import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import type { ProjectCanvasView, ProjectNode } from '@ruimte/contracts';
import { act, Profiler } from 'react';
import { Canvas } from '@/canvas/Canvas';
import { CanvasLineLayer } from '@/canvas/CanvasLines';
import { TextElementView } from '@/canvas/TextElementView';
import { Dock } from '@/shell/Dock';
import { defaultCanvases } from '@/state/canvas';
import { useDocument } from '@/state/document';
import * as projectState from '@/state/project';
import { CellViewContext } from '@/state/workspace-stores';
import { mount, type Mounted } from '../../testing/dom';

let page: Mounted | null = null;
const VIEW_ID = 'zoom-isolation-test';
const NOTE: ProjectNode = { id: 'note-1', kind: 'note', title: 'Note', body: '', x: 0, y: 0, w: 300, h: 200 };
const VIEW: ProjectCanvasView = { kind: 'canvas', id: VIEW_ID, name: 'Main', nodes: [NOTE], texts: [], edges: [], layouts: [] };

function setupStore() {
    const store = defaultCanvases.of(VIEW_ID);
    store.setState({
        viewId: VIEW_ID,
        viewport: { w: 1200, h: 800 },
        camera: { x: 0, y: 0, zoom: 1 },
        nodes: { [NOTE.id]: NOTE },
        order: [NOTE.id],
        texts: {
            t1: { id: 't1', x: 10, y: 20, text: 'Hello', size: 16 }
        },
        lines: {
            l1: {
                id: 'l1',
                x: 0,
                y: 0,
                endX: 120,
                endY: 80,
                stroke: 'ink',
                strokeWidth: 2,
                strokeStyle: 'solid'
            }
        }
    });
    useDocument.setState({ views: [VIEW], activeViewId: VIEW_ID });

    return store;
}

afterEach(async () => {
    await page?.unmount();
    page = null;
    defaultCanvases.release(VIEW_ID);
    useDocument.setState({ views: [], activeViewId: null });
});

/* The first value an ancestor's inline style gives, as inheritance would hand it to the element. */
function fromAncestor(element: Element, read: (style: CSSStyleDeclaration) => string | undefined): string | undefined {
    for (let holder = element.parentElement; holder !== null; holder = holder.parentElement) {
        const value = read(holder.style);

        if (value !== undefined && value !== '') {
            return value;
        }
    }

    return undefined;
}

/*
 * How many pixels on screen a length of an element in the world comes to. happy-dom keeps `calc()`, `max()` and
 * `var()` as text, so this works them out as a browser does, and scales by the transform the canvas put on its world.
 */
function screenPixels(element: Element, length: string): number {
    const resolved = length.replace(
        /var\((--[\w-]+), ([\d.]+)\)/g,
        (_match, name: string, fallback: string) => fromAncestor(element, (style) => style.getPropertyValue(name)) ?? fallback
    );
    const lengths = [...resolved.matchAll(/(-?[\d.]+)px(?: \/ ([\d.]+))?/g)].map(([, pixels, divisor]) => Number(pixels) / Number(divisor ?? 1));
    const scale = fromAncestor(element, (style) => /scale\(([\d.]+)\)/.exec(style.transform)?.[1]);

    return Math.max(...lengths) * Number(scale);
}

describe('what a person aims at on a zoomed canvas', () => {
    test.each([0.25, 2])('a text resize strip and a line hit band keep their size on screen at zoom %p', async (zoom) => {
        const store = setupStore();

        page = mount();
        await page.render(
            <CellViewContext value={VIEW_ID}>
                <Canvas />
            </CellViewContext>
        );
        await act(async () => {
            store.getState().setCamera({ x: 0, y: 0, zoom });
        });

        const strip = page.host.querySelector<HTMLElement>('[data-text-resize="left"]')!;
        const band = page.host.querySelector<SVGPathElement>('[data-canvas-line="l1"] path[stroke="transparent"]')!;

        expect(screenPixels(strip, strip.style.width)).toBeCloseTo(8);
        expect(screenPixels(band, band.style.strokeWidth)).toBeCloseTo(12);
    });

    test('the zoom reaches the lines and texts that read it and none of the nodes', async () => {
        const store = setupStore();
        const zoomOf = (element: Element): string | undefined => fromAncestor(element, (style) => style.getPropertyValue('--canvas-zoom'));

        page = mount();
        await page.render(
            <CellViewContext value={VIEW_ID}>
                <Canvas />
            </CellViewContext>
        );
        await act(async () => {
            store.getState().zoomTo(0.5);
        });

        expect(zoomOf(page.host.querySelector('[data-canvas-line="l1"]')!)).toBe('0.5');
        expect(zoomOf(page.host.querySelector('[data-text-resize="left"]')!)).toBe('0.5');
        expect(zoomOf(page.host.querySelector(`[data-node-id="${NOTE.id}"]`)!)).toBeUndefined();
    });
});

describe('zero-render zoom isolation', () => {
    test('TextElementView does not re-render on zoom', async () => {
        const store = setupStore();
        let renders = 0;

        page = mount();
        await page.render(
            <CellViewContext value={VIEW_ID}>
                <Profiler id="text" onRender={() => renders++}>
                    <TextElementView id="t1" />
                </Profiler>
            </CellViewContext>
        );

        const rendersBefore = renders;

        await act(async () => {
            store.getState().setCamera({ x: 0, y: 0, zoom: 1.5 });
            store.getState().setCamera({ x: 40, y: 20, zoom: 2.25 });
        });

        expect(renders).toBe(rendersBefore);
    });

    test('CanvasLineLayer does not re-render unselected lines on zoom', async () => {
        const store = setupStore();
        let renders = 0;

        page = mount();
        await page.render(
            <CellViewContext value={VIEW_ID}>
                <Profiler id="lines" onRender={() => renders++}>
                    <CanvasLineLayer />
                </Profiler>
            </CellViewContext>
        );

        const rendersBefore = renders;

        await act(async () => {
            store.getState().setCamera({ x: 0, y: 0, zoom: 1.5 });
            store.getState().setCamera({ x: 0, y: 0, zoom: 0.5 });
        });

        expect(renders).toBe(rendersBefore);

        // Selecting the line mounts endpoint handles that scale with zoom.
        await act(async () => {
            store.getState().select(['l1']);
        });

        const handle = page.host.querySelector<SVGCircleElement>('[data-line-handle="start"]');
        expect(handle).not.toBeNull();
        expect(handle!.getAttribute('r')).toBe('10');

        await act(async () => {
            store.getState().setCamera({ x: 0, y: 0, zoom: 2 });
        });

        expect(page.host.querySelector<SVGCircleElement>('[data-line-handle="start"]')!.getAttribute('r')).toBe('2.5');
    });

    test('Dock does not re-render on zoom while its zoom controls readout updates', async () => {
        const store = setupStore();
        const folderSpy = spyOn(projectState, 'shownFolderOf');

        page = mount();
        await page.render(
            <CellViewContext value={VIEW_ID}>
                <Dock />
            </CellViewContext>
        );

        expect(page.host.querySelector('[data-canvas-floor="ledge"]')).not.toBeNull();
        expect(page.host.textContent).toContain('100%');

        const dockRendersBefore = folderSpy.mock.calls.length;

        await act(async () => {
            store.getState().setCamera({ x: 0, y: 0, zoom: 1.5 });
            store.getState().setCamera({ x: 20, y: 30, zoom: 2 });
        });

        // CanvasZoomControls updated to 200%, while Dock itself did not re-render.
        expect(page.host.textContent).toContain('200%');
        expect(folderSpy.mock.calls.length).toBe(dockRendersBefore);

        folderSpy.mockRestore();
    });
});
