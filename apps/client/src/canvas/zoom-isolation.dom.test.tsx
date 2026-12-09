import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import type { ProjectCanvasView, ProjectNode } from '@ruimte/contracts';
import { act, Profiler } from 'react';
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

describe('zero-render zoom isolation', () => {
    test('TextElementView does not re-render on zoom and sizes its resize handles via --canvas-zoom', async () => {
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

        const handles = [...page.host.querySelectorAll<HTMLElement>('[data-text-resize]')];
        expect(handles).toHaveLength(2);
        expect(handles[0]!.style.left).toBe('calc(-4px / var(--canvas-zoom, 1))');
        expect(handles[0]!.style.width).toBe('calc(8px / var(--canvas-zoom, 1))');

        const rendersBefore = renders;

        await act(async () => {
            store.getState().setCamera({ x: 0, y: 0, zoom: 1.5 });
            store.getState().setCamera({ x: 40, y: 20, zoom: 2.25 });
        });

        expect(renders).toBe(rendersBefore);
    });

    test('CanvasLineLayer does not re-render unselected lines on zoom and keeps non-scaling hit areas', async () => {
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

        const hitPath = page.host.querySelector<SVGPathElement>('[data-canvas-line="l1"] path[stroke="transparent"]');
        expect(hitPath).not.toBeNull();
        expect(hitPath!.getAttribute('stroke-width')).toBe('12');
        expect(hitPath!.getAttribute('vector-effect')).toBe('non-scaling-stroke');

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

    test('Dock does not re-render on zoom while its zoom controls readout updates, and only sets the floor attribute when mounted', async () => {
        const store = setupStore();
        const folderSpy = spyOn(projectState, 'shownFolderOf');

        page = mount();
        await page.render(
            <CellViewContext value={VIEW_ID}>
                <Dock />
            </CellViewContext>
        );

        const bar = page.host.querySelector('[data-canvas-floor="ledge"]');
        expect(bar).not.toBeNull();
        expect(page.host.textContent).toContain('100%');

        const dockRendersBefore = folderSpy.mock.calls.length;
        const attrSpy = spyOn(bar!, 'setAttribute');

        await act(async () => {
            store.getState().setCamera({ x: 0, y: 0, zoom: 1.5 });
            store.getState().setCamera({ x: 20, y: 30, zoom: 2 });
        });

        // CanvasZoomControls updated to 200%, while Dock itself did not re-render.
        expect(page.host.textContent).toContain('200%');
        expect(folderSpy.mock.calls.length).toBe(dockRendersBefore);
        expect(attrSpy).not.toHaveBeenCalled();

        // A non-camera Dock re-render (changing locks) still does not re-run the floor-attribute effect.
        await act(async () => {
            store.setState((state) => ({ locks: { ...state.locks, pan: true } }));
        });

        expect(folderSpy.mock.calls.length).toBeGreaterThan(dockRendersBefore);
        expect(attrSpy).not.toHaveBeenCalled();

        attrSpy.mockRestore();
        folderSpy.mockRestore();
    });
});
