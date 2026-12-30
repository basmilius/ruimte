import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { ProjectCanvasView, ProjectNode } from '@ruimte/contracts';
import type { WindowPoint } from '@ruimte/desktop-bridge';
import { act } from 'react';
import type { Camera } from '@/canvas-model/math';
import { liveCanvas } from '@/state/canvas';
import { frameOf, openCanvasPage, type CanvasPage } from '../../testing/canvas-page';
import { installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';

const PLAN: ProjectNode = { id: 'plan', kind: 'note', title: 'Plan', body: 'Hi', x: 400, y: 200, w: 800, h: 600 };
const NOTES: ProjectNode = { id: 'notes', kind: 'note', title: 'Notes', body: 'Hi', x: 2400, y: 200, w: 800, h: 600 };
const MAIN: ProjectCanvasView = { kind: 'canvas', id: 'main', name: 'Main', nodes: [PLAN, NOTES], texts: [], edges: [], layouts: [] };
const START: Camera = { x: 40, y: 30, zoom: 0.3 };

const matchMedia = window.matchMedia;
const elementsFromPoint = document.elementsFromPoint;

let canvas: CanvasPage;
let doubleTap: (at: WindowPoint) => void;

function camera(): Camera {
    return liveCanvas('main')!.camera;
}

async function doubleTapOn(...elements: Element[]): Promise<void> {
    document.elementsFromPoint = () => elements;
    await act(async () => doubleTap({ x: 10, y: 10 }));
}

beforeEach(async () => {
    installDesktop({
        trackpad: {
            haptic: () => {},
            onSmartZoom: (listener) => {
                doubleTap = listener;

                return () => {};
            }
        }
    });
    canvas = await openCanvasPage(new FakeMachine(), [MAIN], PLAN.id);
    // Without motion the camera is there at once, so nothing waits for a frame.
    window.matchMedia = (query) => {
        const list = matchMedia.call(window, query);
        Object.defineProperty(list, 'matches', { value: query.includes('prefers-reduced-motion') });

        return list;
    };
    await act(async () => {
        liveCanvas('main')!.setViewport({ w: 1280, h: 800 });
        liveCanvas('main')!.setCamera(START);
    });
});

afterEach(async () => {
    await canvas.close();
    window.matchMedia = matchMedia;
    document.elementsFromPoint = elementsFromPoint;
    removeDesktop();
});

test('a double-tap with two fingers zooms to the node under it without selecting it, and a second one goes back', async () => {
    await doubleTapOn(frameOf(canvas, PLAN.id));
    expect(camera().zoom).toBeCloseTo((800 - 96) / 600);
    expect(liveCanvas('main')!.selection).toEqual([]);

    await doubleTapOn(frameOf(canvas, PLAN.id));
    expect(camera()).toEqual(START);
});

test('the way back is a step in the history of the camera too', async () => {
    await doubleTapOn(frameOf(canvas, PLAN.id));
    await act(async () => void liveCanvas('main')!.stepCamera(-1));

    expect(camera()).toEqual(START);
});

test('reaches the node a browser page is parked over, and nothing behind a dialog or while zoom is locked', async () => {
    const dialog = document.createElement('div');
    await doubleTapOn(dialog, frameOf(canvas, PLAN.id));
    expect(camera()).toEqual(START);

    await act(async () => liveCanvas('main')!.toggleLock('zoom'));
    await doubleTapOn(frameOf(canvas, PLAN.id));
    expect(camera()).toEqual(START);

    await act(async () => liveCanvas('main')!.toggleLock('zoom'));
    await doubleTapOn(document.createElement('webview'), frameOf(canvas, PLAN.id));
    expect(camera().zoom).toBeGreaterThan(START.zoom);
});
