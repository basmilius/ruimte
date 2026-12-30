import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { ProjectCanvasView, ProjectNode } from '@ruimte/contracts';
import { act } from 'react';
import { liveCanvas } from '@/state/canvas';
import { frameOf, openCanvasPage, type CanvasPage } from '../../testing/canvas-page';
import { installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';

const PLAN: ProjectNode = { id: 'plan', kind: 'note', title: 'Plan', body: 'Hi', x: 400, y: 200, w: 800, h: 600 };
const MAIN: ProjectCanvasView = { kind: 'canvas', id: 'main', name: 'Main', nodes: [PLAN], texts: [], edges: [], layouts: [] };

const matchMedia = window.matchMedia;
const animate = Element.prototype.animate;

let canvas: CanvasPage;
let ticks: string[];
let drawn: Element[];
let at = 0;

async function pinch(target: Element, deltas: number[]): Promise<void> {
    for (const deltaY of deltas) {
        const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY });
        // The page of the tests does not read the key off the init of a wheel event, and its own time would pass between two.
        Object.defineProperties(event, { ctrlKey: { value: true }, timeStamp: { value: (at += 16) } });
        await act(async () => void target.dispatchEvent(event));
    }
}

beforeEach(async () => {
    ticks = [];
    drawn = [];
    installDesktop({ trackpad: { haptic: (pattern) => ticks.push(pattern), onSmartZoom: () => () => {} } });
    Element.prototype.animate = function (this: Element) {
        drawn.push(this);

        return { finish: () => {} } as Animation;
    };
    canvas = await openCanvasPage(new FakeMachine(), [MAIN], PLAN.id);
    await act(async () => {
        liveCanvas('main')!.setViewport({ w: 1280, h: 800 });
        liveCanvas('main')!.toggleMaximizedNode(PLAN.id);
    });
    drawn = [];
});

afterEach(async () => {
    await canvas.close();
    window.matchMedia = matchMedia;
    Element.prototype.animate = animate;
    removeDesktop();
});

test('pinching on a maximized node brings it back with one tick, and the rest of the pinch leaves the camera alone', async () => {
    const camera = liveCanvas('main')!.camera;
    await pinch(frameOf(canvas, PLAN.id), [10, 10]);
    expect(new Set(drawn)).toEqual(new Set([frameOf(canvas, PLAN.id)]));
    expect(liveCanvas('main')!.maximizedId).toBe(PLAN.id);

    await pinch(frameOf(canvas, PLAN.id), [10, 10, 10]);
    expect(liveCanvas('main')!.maximizedId).toBeNull();
    expect(ticks).toEqual(['level']);
    expect(liveCanvas('main')!.camera).toEqual(camera);
});

test('with reduced motion the node stays still and still comes back', async () => {
    window.matchMedia = (query) => {
        const list = matchMedia.call(window, query);
        Object.defineProperty(list, 'matches', { value: query.includes('prefers-reduced-motion') });

        return list;
    };
    await pinch(frameOf(canvas, PLAN.id), [10, 10, 10]);
    expect(drawn).toEqual([]);
    expect(liveCanvas('main')!.maximizedId).toBeNull();
});
