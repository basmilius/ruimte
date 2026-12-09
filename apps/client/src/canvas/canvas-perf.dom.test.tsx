import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ProjectCanvasView, ProjectNode } from '@ruimte/contracts';
import { act } from 'react';
import { Canvas } from '@/canvas/Canvas';
import { DerivedCards } from '@/canvas/DerivedCards';
import { defaultCanvases } from '@/state/canvas';
import { useContributions } from '@/state/extension-registry';
import { CellViewContext } from '@/state/workspace-stores';
import { setGapModifierDown } from '@/surface/canvas/gap-modifier';
import { installWorkspaceRegistries } from '@/wiring/workspace-registries';
import { mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

installWorkspaceRegistries();

const NOTE_A: ProjectNode = { id: 'a', kind: 'note', title: 'A', body: '', x: 0, y: 0, w: 320, h: 240 };
const NOTE_B: ProjectNode = { id: 'b', kind: 'note', title: 'B', body: '', x: 400, y: 0, w: 320, h: 240 };
const NOTE_C: ProjectNode = { id: 'c', kind: 'note', title: 'C', body: '', x: 800, y: 0, w: 320, h: 240 };
const MAIN: ProjectCanvasView = {
    kind: 'canvas',
    id: 'main',
    name: 'Main',
    nodes: [NOTE_A, NOTE_B, NOTE_C],
    texts: [{ id: 'label', x: 0, y: 400, text: 'Stationary label', size: 18 }],
    lines: [{ id: 'line-1', x: 0, y: 500, endX: 200, endY: 500, stroke: 'ink', strokeWidth: 2, strokeStyle: 'solid' }],
    edges: [],
    layouts: []
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let mounted: Mounted;
let canvasRenders = 0;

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

function zIndexOf(id: string): number {
    return Number(mounted.host.querySelector<HTMLElement>(`[data-node-id="${id}"]`)?.style.zIndex);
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

describe('Canvas root decoupling and stacking stability', () => {
    test('does not re-render on selection clicks or single-node drags', async () => {
        const beforeSelection = canvasRenders;

        await act(async () => {
            store().getState().select(['c']);
            store().getState().select(['a']);
            store().getState().select(['c']);
        });

        expect(canvasRenders).toBe(beforeSelection);

        const surface = mounted.host.querySelector<HTMLElement>('[data-canvas-surface]')!;
        const topHeader = mounted.host.querySelector<HTMLElement>('[data-node-id="c"] [data-node-header]')!;
        const beforeDrag = canvasRenders;

        await act(async () => {
            topHeader.dispatchEvent(pointer('pointerdown', 840, 20));
            surface.dispatchEvent(pointer('pointermove', 856, 20));
            surface.dispatchEvent(pointer('pointermove', 872, 36));
            surface.dispatchEvent(pointer('pointermove', 888, 52));
            surface.dispatchEvent(pointer('pointerup', 888, 52));
        });

        expect(canvasRenders).toBe(beforeDrag);
        expect(store().getState().nodes.c).toMatchObject({ x: 848, y: 32 });
    });

    test('clicking a background node only bumps its z-index and leaves sibling z-indexes unchanged', async () => {
        const initialA = zIndexOf('a');
        const initialB = zIndexOf('b');
        const initialC = zIndexOf('c');

        expect(initialA).toBeLessThan(initialB);
        expect(initialB).toBeLessThan(initialC);

        await act(async () => {
            store().getState().bringToFront('a');
        });

        const afterFrontA = zIndexOf('a');

        expect(afterFrontA).toBeGreaterThan(initialC);
        expect(zIndexOf('b')).toBe(initialB);
        expect(zIndexOf('c')).toBe(initialC);

        await act(async () => {
            store().getState().bringToFront('b');
        });

        expect(zIndexOf('b')).toBeGreaterThan(afterFrontA);
        expect(zIndexOf('a')).toBe(afterFrontA);
        expect(zIndexOf('c')).toBe(initialC);
    });

    test('sets --canvas-zoom on mount and zoom while pure pans skip backgroundSize, backgroundImage and --canvas-zoom writes', async () => {
        const root = mounted.host.querySelector<HTMLElement>('[data-canvas-surface]')!;
        const world = root.firstElementChild as HTMLElement;

        expect(world.style.getPropertyValue('--canvas-zoom')).toBe('1');
        expect(root.style.backgroundSize).toBe('24px 24px');

        // Sentinel values verify that pure pan frames skip rewriting zoom-dependent ground styles.
        root.style.backgroundSize = '1px 1px';
        let zoomWrites = 0;
        const originalSetProperty = world.style.setProperty.bind(world.style);
        world.style.setProperty = (property: string, value: string | null, priority?: string) => {
            if (property === '--canvas-zoom') {
                zoomWrites++;
            }

            originalSetProperty(property, value, priority);
        };

        await act(async () => {
            store().getState().setCamera({ x: 120, y: -40, zoom: 1 });
            store().getState().setCamera({ x: 240, y: -80, zoom: 1 });
        });

        expect(zoomWrites).toBe(0);
        expect(root.style.backgroundSize).toBe('1px 1px');
        expect(root.style.backgroundPosition).toBe('240px -80px');
        expect(world.style.transform).toBe('translate(240px, -80px) scale(1)');

        await act(async () => {
            store().getState().setCamera({ x: 240, y: -80, zoom: 1.5 });
        });

        expect(zoomWrites).toBe(1);
        expect(root.style.backgroundSize).toBe('36px 36px');
        expect(world.style.getPropertyValue('--canvas-zoom')).toBe('1.5');
        expect(world.style.transform).toBe('translate(240px, -80px) scale(1.5)');
    });

    test('caches stationary text measurements across drag frames and clears guides when drag ends', async () => {
        const textElement = mounted.host.querySelector<HTMLElement>('[data-text-id="label"]')!;
        let textMeasurements = 0;
        const originalRect = textElement.getBoundingClientRect.bind(textElement);
        textElement.getBoundingClientRect = () => {
            textMeasurements++;

            return originalRect();
        };

        const surface = mounted.host.querySelector<HTMLElement>('[data-canvas-surface]')!;
        const header = mounted.host.querySelector<HTMLElement>('[data-node-id="c"] [data-node-header]')!;

        await act(async () => {
            header.dispatchEvent(pointer('pointerdown', 840, 20));
            surface.dispatchEvent(pointer('pointermove', 856, 20));
        });

        await until(() => mounted.host.querySelector('[data-alignment-guides]') !== null);
        const afterFirstFrame = textMeasurements;

        expect(afterFirstFrame).toBe(1);

        await act(async () => {
            surface.dispatchEvent(pointer('pointermove', 872, 20));
            surface.dispatchEvent(pointer('pointermove', 888, 20));
            surface.dispatchEvent(pointer('pointermove', 904, 20));
        });

        expect(textMeasurements).toBe(afterFirstFrame);

        await act(async () => {
            surface.dispatchEvent(pointer('pointerup', 904, 20));
        });

        expect(mounted.host.querySelector('[data-alignment-guides]')).toBeNull();
    });

    test('isolates GapHandles until Alt is held and mounts zero node layers without node-layer extensions', async () => {
        expect(mounted.host.querySelector('[data-gap-handles]')).toBeNull();

        const beforeLayers = useContributions.getState().canvasLayers;

        try {
            await act(async () => {
                useContributions.setState({ canvasLayers: beforeLayers.filter((layer) => layer.place !== 'node') });
            });

            expect(mounted.host.querySelectorAll('[data-node-layer]')).toHaveLength(0);
        } finally {
            await act(async () => {
                useContributions.setState({ canvasLayers: beforeLayers });
            });
        }

        const beforeAlt = canvasRenders;

        await act(async () => {
            setGapModifierDown(true);
        });

        expect(canvasRenders).toBe(beforeAlt);
        expect(mounted.host.querySelector('[data-gap-handles]')).not.toBeNull();
        expect(mounted.host.querySelectorAll('[data-gap-id]').length).toBeGreaterThan(0);

        await act(async () => {
            setGapModifierDown(false);
        });

        expect(canvasRenders).toBe(beforeAlt);
        expect(mounted.host.querySelector('[data-gap-handles]')).toBeNull();
    });

    test('DerivedCards does not re-render while dragging or resizing nodes', async () => {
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
