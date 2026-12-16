import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import type { ProjectCanvasView, ProjectNode } from '@ruimte/contracts';
import { act } from 'react';
import { visibleRect } from '@/canvas-model/math';
import { Minimap } from '@/canvas/Minimap';
import { minimapScale, minimapWorld, rectOnMap } from '@/canvas/minimap-geometry';
import * as groupWaits from '@/canvas/use-group-waits';
import { canvasOfNode, defaultCanvases } from '@/state/canvas';
import { useSettings } from '@/state/settings';
import { useUi } from '@/state/ui';
import { CellViewContext } from '@/state/workspace-stores';
import { openCanvasPage, type CanvasPage } from '../../testing/canvas-page';
import { clickOn, mount, until } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';

const PLAN: ProjectNode = { id: 'plan', kind: 'note', title: 'Plan', body: 'Ship it', x: 0, y: 0, w: 400, h: 320 };
const FAR: ProjectNode = { id: 'far', kind: 'note', title: 'Far away', body: 'Out of sight', x: 2000, y: 1000, w: 400, h: 320 };
const MAIN: ProjectCanvasView = { kind: 'canvas', id: 'main', name: 'Main', nodes: [PLAN, FAR], texts: [], edges: [], layouts: [] };
const VIEWPORT = { w: 1280, h: 800 };

let machine: FakeMachine;
let canvas: CanvasPage | null = null;

function theMap(): SVGSVGElement | null {
    return document.querySelector('svg[role="img"][aria-label="Canvas map"]');
}

function mapSwitch(): HTMLElement | null {
    return document.querySelector('[role="switch"][aria-label="Canvas map"]');
}

function store() {
    return canvasOfNode(PLAN.id)!;
}

async function open(): Promise<void> {
    canvas = await openCanvasPage(machine, [MAIN], PLAN.id);
    // The page has no layout to measure, so the canvas gets the size a window would give it.
    await act(async () => {
        store().getState().setViewport(VIEWPORT);
        store().getState().setCamera({ x: 0, y: 0, zoom: 1 });
    });
}

beforeEach(() => {
    machine = new FakeMachine();
});

afterEach(async () => {
    await act(async () => useUi.getState().setSettings({ open: false }));
    await canvas?.close();
    canvas = null;
    useSettings.getState().update({ canvasMinimap: false });
});

describe('the map of a canvas', () => {
    test('stays away until a person turns it on in Settings, Views, and goes again when they turn it off', async () => {
        await open();
        expect(theMap()).toBeNull();

        await act(async () => useUi.getState().setSettings({ open: true, section: 'views' }));
        await until(() => mapSwitch() !== null);
        expect(mapSwitch()?.getAttribute('aria-checked')).toBe('false');

        await clickOn(mapSwitch());
        await until(() => theMap() !== null);
        expect(mapSwitch()?.getAttribute('aria-checked')).toBe('true');
        expect([...theMap()!.querySelectorAll('[data-minimap-node]')].map((rect) => rect.getAttribute('data-minimap-node')).sort()).toEqual([FAR.id, PLAN.id]);

        await clickOn(mapSwitch());
        await until(() => theMap() === null);
    });

    test('a click on a spot of the map brings it to the middle of the view at the zoom it had', async () => {
        useSettings.getState().update({ canvasMinimap: true });
        await open();
        await until(() => theMap() !== null);
        const camera = store().getState().camera;
        const scale = minimapScale(minimapWorld({ x: 0, y: 0, w: 2400, h: 1320 }, visibleRect(camera, VIEWPORT)));
        const far = rectOnMap(scale, FAR);

        await act(async () => {
            const map = theMap()!;
            const at = { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: far.x + far.w / 2, clientY: far.y + far.h / 2 };
            map.dispatchEvent(new PointerEvent('pointerdown', at));
            map.dispatchEvent(new PointerEvent('pointerup', at));
        });

        const after = store().getState().camera;
        expect(after.zoom).toBe(1);
        expect(VIEWPORT.w / 2 - after.x).toBeCloseTo(FAR.x + FAR.w / 2);
        expect(VIEWPORT.h / 2 - after.y).toBeCloseTo(FAR.y + FAR.h / 2);
        // The press stayed on the map: nothing on the canvas was selected or boxed by it.
        expect(store().getState().selection).toEqual([]);
        expect(store().getState().panning).toBe(false);
    });

    test('a drag the map leaves halfway, when it goes, stops panning the canvas', async () => {
        useSettings.getState().update({ canvasMinimap: true });
        await open();
        await until(() => theMap() !== null);

        await act(async () => {
            theMap()!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: 20, clientY: 20 }));
        });
        expect(store().getState().panning).toBe(true);

        await act(async () => useSettings.getState().update({ canvasMinimap: false }));
        await until(() => theMap() === null);
        expect(store().getState().panning).toBe(false);
    });

    test('keeps a single store subscription and skips attention grouping while dragging a node', async () => {
        const viewId = 'minimap-drag-test';
        const isolated = defaultCanvases.of(viewId);
        isolated.setState({
            viewId,
            viewport: VIEWPORT,
            camera: { x: 0, y: 0, zoom: 1 },
            nodes: {
                [PLAN.id]: { ...PLAN, status: 'needs-you' },
                [FAR.id]: FAR
            },
            order: [PLAN.id, FAR.id],
            selection: [PLAN.id]
        });
        useSettings.getState().update({ canvasMinimap: true });

        const mounted = mount();

        try {
            await mounted.render(
                <CellViewContext value={viewId}>
                    <Minimap />
                </CellViewContext>
            );

            const map = mounted.host.querySelector<SVGSVGElement>('svg[role="img"][aria-label="Canvas map"]');
            expect(map).not.toBeNull();
            expect(map!.querySelector<SVGPathElement>(`[data-minimap-waiting="${PLAN.id}"]`)?.getAttribute('d')).toBe('M200 160h0');

            const subscribeSpy = spyOn(isolated, 'subscribe');
            const waitingSpy = spyOn(groupWaits, 'waitingShown');

            await act(async () => {
                isolated.getState().moveSelected(48, 32, true);
                isolated.getState().moveSelected(48, 32, false);
                isolated.getState().settleMove();
            });

            expect(subscribeSpy).not.toHaveBeenCalled();
            expect(waitingSpy).not.toHaveBeenCalled();
            // The waiting dot still tracks the dragged node's new center.
            const moved = isolated.getState().nodes[PLAN.id]!;
            expect(map!.querySelector<SVGPathElement>(`[data-minimap-waiting="${PLAN.id}"]`)?.getAttribute('d')).toBe(
                `M${moved.x + moved.w / 2} ${moved.y + moved.h / 2}h0`
            );

            // Camera updates still repaint the frame through the single existing subscription.
            const frameBefore = map!.querySelector('[data-minimap-frame]')!.getAttribute('x');
            await act(async () => {
                isolated.getState().panBy(-400, 0);
            });
            expect(map!.querySelector('[data-minimap-frame]')!.getAttribute('x')).not.toBe(frameBefore);

            subscribeSpy.mockRestore();
            waitingSpy.mockRestore();
        } finally {
            await mounted.unmount();
            defaultCanvases.release(viewId);
        }
    });
});
