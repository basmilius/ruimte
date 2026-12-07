import { afterEach, describe, expect, test } from 'bun:test';
import type { ProjectCanvasView, ProjectNode } from '@ruimte/contracts';
import { act } from 'react';
import { canvasOfNode } from '@/state/canvas';
import { contribute } from '@/state/extension-registry';
import { openCanvasPage, type CanvasPage } from '../../testing/canvas-page';
import { until } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';

const BACK: ProjectNode = { id: 'back', kind: 'note', title: 'Back', body: '', x: 0, y: 0, w: 400, h: 320 };
const FRONT: ProjectNode = { id: 'front', kind: 'note', title: 'Front', body: '', x: 200, y: 100, w: 400, h: 320 };
const FOLDED: ProjectNode = {
    id: 'folded',
    kind: 'group',
    title: 'Folded',
    x: 2000,
    y: 0,
    w: 600,
    h: 40,
    collapsed: true,
    expandedHeight: 600,
    memberIds: ['inside']
};
const INSIDE: ProjectNode = { id: 'inside', kind: 'note', title: 'Inside', body: '', x: 2040, y: 80, w: 200, h: 100 };
const MAIN: ProjectCanvasView = { kind: 'canvas', id: 'main', name: 'Main', nodes: [FOLDED, INSIDE, BACK, FRONT], texts: [], edges: [], layouts: [] };

let canvas: CanvasPage | null = null;
let remove: (() => void) | null = null;

afterEach(async () => {
    remove?.();
    remove = null;
    await canvas?.close();
    canvas = null;
});

function drawnFor(host: HTMLElement): string[] {
    return [...host.querySelectorAll('[data-layer-for]')].map((element) => element.getAttribute('data-layer-for') ?? '').sort();
}

function zOf(element: Element | null): string {
    return (element as HTMLElement | null)?.style.zIndex ?? '';
}

describe('a canvas overlay drawn per node', () => {
    test('draws once for every node no group hides, at that node height in the stack, and not while a node is maximized', async () => {
        remove = contribute('canvasLayers', {
            id: 'test/per-node',
            place: 'node',
            component: ({ node }) => <span data-layer-for={node.id} />
        });
        canvas = await openCanvasPage(new FakeMachine(), [MAIN], BACK.id);
        const { host } = canvas.page;
        await until(() => drawnFor(host).length > 0);

        expect(drawnFor(host)).toEqual(['back', 'folded', 'front']);
        for (const id of ['back', 'front']) {
            const frame = host.querySelector(`[data-node-id="${id}"]`);
            expect(zOf(host.querySelector(`[data-layer-for="${id}"]`)?.parentElement ?? null)).toBe(zOf(frame));
        }
        expect(Number(zOf(host.querySelector('[data-layer-for="front"]')?.parentElement ?? null))).toBeGreaterThan(
            Number(zOf(host.querySelector('[data-layer-for="back"]')?.parentElement ?? null))
        );

        await act(async () => canvasOfNode(BACK.id)!.getState().toggleMaximizedNode(BACK.id));

        expect(drawnFor(host)).toEqual([]);
    });
});
