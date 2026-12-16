import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ProjectCanvasView, ProjectNode } from '@ruimte/contracts';
import { act } from 'react';
import { Canvas } from '@/canvas/Canvas';
import { DerivedCards } from '@/canvas/DerivedCards';
import { defaultCanvases } from '@/state/canvas';
import type { CanvasPatch } from '@/state/canvas-model';
import { CellViewContext } from '@/state/workspace-stores';
import { setGapModifierDown } from '@/surface/canvas/gap-modifier';
import { installWorkspaceRegistries } from '@/wiring/workspace-registries';
import { mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

installWorkspaceRegistries();

function note(id: string, x: number, y: number): ProjectNode {
    return { id, kind: 'note', title: id.toUpperCase(), body: '', x, y, w: 320, h: 240 };
}

const MAIN: ProjectCanvasView = {
    kind: 'canvas',
    id: 'main',
    name: 'Main',
    nodes: [note('a', 0, 0), note('b', 400, 0), note('c', 800, 0)],
    texts: [{ id: 'label', x: 0, y: 400, text: 'Stationary label', size: 18 }],
    lines: [{ id: 'line-1', x: 0, y: 500, endX: 200, endY: 500, stroke: 'ink', strokeWidth: 2, strokeStyle: 'solid' }],
    edges: [],
    layouts: []
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let mounted: Mounted;
let canvasRenders = 0;

/* Runs the canvas's own render under a counter: the root staying out of a gesture is what this file holds. */
function TrackedCanvas() {
    canvasRenders++;

    return Canvas();
}

function store() {
    return defaultCanvases.peek('main')!;
}

function pointer(type: string, x: number, y: number): PointerEvent {
    return new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: x, clientY: y });
}

function surface(): HTMLElement {
    return mounted.host.querySelector<HTMLElement>('[data-canvas-surface]')!;
}

function headerOf(id: string): HTMLElement {
    return mounted.host.querySelector<HTMLElement>(`[data-node-id="${id}"] [data-node-header]`)!;
}

function zIndexOf(id: string): number {
    return Number(mounted.host.querySelector<HTMLElement>(`[data-node-id="${id}"]`)?.style.zIndex);
}

function guideLines(): number {
    return mounted.host.querySelectorAll('[data-alignment-guides] line').length;
}

function arrival(changes: Partial<CanvasPatch>): CanvasPatch {
    return { nodes: [], texts: [], edges: [], removed: { nodes: [], texts: [], edges: [] }, order: [], layouts: null, ...changes };
}

beforeEach(async () => {
    canvasRenders = 0;
    setGapModifierDown(false);
    machine = new FakeMachine();
    machine.answer('project.save', ({ baseRev }) => ({ rev: baseRev + 1 }) as never);
    workspace = await openFakeWorkspace(machine, { views: [MAIN] }, { activeViewId: MAIN.id, views: {} });
    mounted = mount();
    await mounted.render(
        <CellViewContext value="main">
            <TrackedCanvas />
        </CellViewContext>
    );
    await until(() => mounted.host.querySelector('[data-node-id="a"]') !== null);
    await act(async () => {
        store().getState().setViewport({ w: 1600, h: 1200 });
        store().getState().setCamera({ x: 0, y: 0, zoom: 1 });
    });
});

afterEach(async () => {
    setGapModifierDown(false);
    await mounted.unmount();
    workspace.close();
});

describe('the canvas root during a gesture', () => {
    test('stays out of a selection change and of a single-node drag', async () => {
        const beforeSelection = canvasRenders;

        await act(async () => {
            store().getState().select(['c']);
            store().getState().select(['a']);
            store().getState().select(['c']);
        });

        expect(canvasRenders).toBe(beforeSelection);

        const beforeDrag = canvasRenders;

        await act(async () => {
            headerOf('c').dispatchEvent(pointer('pointerdown', 840, 20));
            surface().dispatchEvent(pointer('pointermove', 856, 20));
            surface().dispatchEvent(pointer('pointermove', 872, 36));
            surface().dispatchEvent(pointer('pointermove', 888, 52));
            surface().dispatchEvent(pointer('pointerup', 888, 52));
        });

        expect(canvasRenders).toBe(beforeDrag);
        expect(store().getState().nodes.c).toMatchObject({ x: 848, y: 32 });
    });

    test('the cards beside nodes stay out of a drag and a resize', async () => {
        let derivedRenders = 0;
        const stacking = { a: 1, b: 2, c: 3 };

        function TrackedDerivedCards() {
            derivedRenders++;

            return DerivedCards({ stacking });
        }

        const isolated = mount();
        await isolated.render(
            <CellViewContext value="main">
                <TrackedDerivedCards />
            </CellViewContext>
        );
        const afterMount = derivedRenders;

        await act(async () => {
            store().getState().select(['a']);
            store().getState().moveSelected(32, 16, true);
            store().getState().moveSelected(32, 16, false);
            store().getState().resizeNode('a', { x: 64, y: 32, w: 400, h: 300 });
        });

        expect(derivedRenders).toBe(afterMount);
        await isolated.unmount();
    });
});

describe('stacking', () => {
    test('a node brought to the front goes over the others, which keep their z-index', async () => {
        const initialB = zIndexOf('b');
        const initialC = zIndexOf('c');

        expect(zIndexOf('a')).toBeLessThan(initialB);
        expect(initialB).toBeLessThan(initialC);

        await act(async () => {
            store().getState().bringToFront('a');
        });

        const frontA = zIndexOf('a');

        expect(frontA).toBeGreaterThan(initialC);
        expect(zIndexOf('b')).toBe(initialB);
        expect(zIndexOf('c')).toBe(initialC);

        await act(async () => {
            store().getState().bringToFront('b');
        });

        expect(zIndexOf('b')).toBeGreaterThan(frontA);
        expect(zIndexOf('a')).toBe(frontA);
        expect(zIndexOf('c')).toBe(initialC);
    });

    test('a view loaded again stacks as the file says, whatever was brought to the front before', async () => {
        await act(async () => {
            store().getState().bringToFront('a');
        });

        expect(zIndexOf('a')).toBeGreaterThan(zIndexOf('c'));

        await act(async () => {
            store()
                .getState()
                .loadView({ ...MAIN, nodes: [note('c', 800, 0), note('a', 0, 0), note('b', 400, 0)] }, null);
        });

        expect(zIndexOf('c')).toBeLessThan(zIndexOf('a'));
        expect(zIndexOf('a')).toBeLessThan(zIndexOf('b'));
    });

    test('a node that arrives from another writer lands where the order puts it', async () => {
        await act(async () => {
            store().getState().bringToFront('a');
            store()
                .getState()
                .applyExternal(arrival({ nodes: [note('d', 0, 700)], order: ['b', 'd', 'c', 'a'] }));
        });

        expect(zIndexOf('b')).toBeLessThan(zIndexOf('d'));
        expect(zIndexOf('d')).toBeLessThan(zIndexOf('c'));
        expect(zIndexOf('c')).toBeLessThan(zIndexOf('a'));
    });
});

describe('the ground', () => {
    test('follows a pan and a zoom', async () => {
        const root = surface();
        const world = root.firstElementChild as HTMLElement;

        expect(root.style.backgroundSize).toBe('24px 24px');

        await act(async () => {
            store().getState().setCamera({ x: 240, y: -80, zoom: 1 });
        });

        expect(root.style.backgroundSize).toBe('24px 24px');
        expect(root.style.backgroundPosition).toBe('240px -80px');
        expect(world.style.transform).toBe('translate(240px, -80px) scale(1)');

        await act(async () => {
            store().getState().setCamera({ x: 240, y: -80, zoom: 1.5 });
        });

        expect(root.style.backgroundSize).toBe('36px 36px');
        expect(root.style.backgroundPosition).toBe('240px -80px');
        expect(world.style.transform).toBe('translate(240px, -80px) scale(1.5)');

        await act(async () => {
            store().getState().setCamera({ x: 0, y: 0, zoom: 1 });
        });

        expect(root.style.backgroundSize).toBe('24px 24px');
        expect(root.style.backgroundPosition).toBe('0px 0px');
    });
});

describe('alignment guides during a drag', () => {
    test('follow a node another writer adds, moves and removes while the drag runs', async () => {
        await act(async () => {
            headerOf('c').dispatchEvent(pointer('pointerdown', 840, 20));
            surface().dispatchEvent(pointer('pointermove', 888, 52));
        });

        const dragged = store().getState().nodes.c!;

        expect(guideLines()).toBe(0);

        await act(async () => {
            store()
                .getState()
                .applyExternal(arrival({ nodes: [note('d', dragged.x, 700)], order: ['a', 'b', 'c', 'd'] }));
        });

        expect(guideLines()).toBeGreaterThan(0);

        await act(async () => {
            store()
                .getState()
                .applyExternal(arrival({ nodes: [note('d', dragged.x + 5, 700)], order: ['a', 'b', 'c', 'd'] }));
        });

        expect(guideLines()).toBe(0);

        await act(async () => {
            store()
                .getState()
                .applyExternal(arrival({ nodes: [note('d', dragged.x, 700)], order: ['a', 'b', 'c', 'd'] }));
        });

        expect(guideLines()).toBeGreaterThan(0);

        await act(async () => {
            store()
                .getState()
                .applyExternal(arrival({ removed: { nodes: ['d'], texts: [], edges: [] }, order: ['a', 'b', 'c'] }));
        });

        expect(guideLines()).toBe(0);
    });

    test('show on the first frame that aligns and go when the drag ends', async () => {
        await act(async () => {
            headerOf('c').dispatchEvent(pointer('pointerdown', 840, 20));
            surface().dispatchEvent(pointer('pointermove', 856, 20));
        });

        expect(guideLines()).toBeGreaterThan(0);

        await act(async () => {
            surface().dispatchEvent(pointer('pointerup', 856, 20));
        });

        expect(mounted.host.querySelector('[data-alignment-guides]')).toBeNull();
        expect(store().getState().gesturing).toBe(false);
    });
});

describe('gap handles', () => {
    test('show while Alt is held and stay through a gap drag that outlasts it', async () => {
        expect(mounted.host.querySelector('[data-gap-handles]')).toBeNull();

        await act(async () => {
            setGapModifierDown(true);
        });

        const handle = mounted.host.querySelector<HTMLElement>('[data-gap-id]');

        expect(handle).not.toBeNull();

        const before = store().getState().nodes.c!.x;

        await act(async () => {
            handle!.dispatchEvent(pointer('pointerdown', 360, 120));
            surface().dispatchEvent(pointer('pointermove', 408, 120));
        });
        await act(async () => {
            setGapModifierDown(false);
        });

        expect(mounted.host.querySelector('[data-gap-id]')).not.toBeNull();
        expect(mounted.host.querySelector('[data-alignment-guides]')).toBeNull();
        expect(store().getState().nodes.c!.x).toBeGreaterThan(before);

        await act(async () => {
            surface().dispatchEvent(pointer('pointerup', 408, 120));
        });

        expect(mounted.host.querySelector('[data-gap-handles]')).toBeNull();
    });
});
