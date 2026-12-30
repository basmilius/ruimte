import { describe, expect, test } from 'bun:test';
import type { ProjectView } from '@ruimte/contracts';
import { aimAtPoint, aimZoom, aimBox, labelOf, type AimWorld } from '@/capture/sources/aim';
import type { CanvasNode } from '@/state/canvas';

function node(id: string, patch: Partial<CanvasNode> = {}): CanvasNode {
    return { id, kind: 'note', title: id, x: 0, y: 0, w: 100, h: 100, ...patch } as CanvasNode;
}

interface Layout {
    nodes?: CanvasNode[];
    order?: string[];
    hidden?: string[];
    maximizedId?: string | null;
    zoom?: number;
    views?: ProjectView[];
    pages?: Record<string, { title: string; failed: boolean }>;
    project?: string | null;
}

/* A window of 1200 by 800 with a sidebar, a canvas in the cell from (200, 40) and a chat beside it from (800, 40). */
function world(layout: Layout = {}): AimWorld {
    const nodes = Object.fromEntries((layout.nodes ?? []).map((entry) => [entry.id, entry]));

    const views = layout.views ?? [
        { id: 'canvas', kind: 'canvas', name: 'Main canvas', nodes: [], texts: [], edges: [], layouts: [] },
        { id: 'chat', kind: 'chat', name: 'Planning', node: {} }
    ];

    return {
        windowSize: () => ({ width: 1200, height: 800 }),
        cells: () => [
            { viewId: 'canvas', box: { x: 200, y: 40, width: 600, height: 760 } },
            { viewId: 'chat', box: { x: 800, y: 40, width: 400, height: 760 } }
        ],
        canvas: (viewId) =>
            viewId === 'canvas'
                ? {
                      nodes,
                      order: layout.order ?? Object.keys(nodes),
                      hidden: new Set(layout.hidden ?? []),
                      maximizedId: layout.maximizedId ?? null,
                      camera: { x: 0, y: 0, zoom: layout.zoom ?? 1 }
                  }
                : null,
        view: (viewId) => views.find((view) => view.id === viewId),
        looseLabel: (viewId) => (viewId === 'src/main.ts' ? 'main.ts' : null),
        projectName: () => (layout.project === undefined ? 'Ruimte Dev' : layout.project),
        page: (id) => layout.pages?.[id]
    };
}

test('a node is drawn larger or smaller by the zoom of its canvas, and anything else as laid out', () => {
    const aim = { kind: 'node', viewId: 'canvas', nodeId: 'a' } as const;
    const at = (zoom: number, maximizedId?: string) => aimZoom(aim, world({ nodes: [node('a')], zoom, maximizedId }));

    // What a recording divides the drawn size by, so a node records at one size at any zoom.
    expect(aimBox(aim, world({ nodes: [node('a')], zoom: 0.5 }))!.width / at(0.5)).toBe(aimBox(aim, world({ nodes: [node('a')] }))!.width);
    expect(at(0.5, 'a')).toBe(1);
    expect(aimZoom({ kind: 'view', viewId: 'canvas' }, world({ zoom: 0.5 }))).toBe(1);
    expect(aimZoom({ kind: 'window' }, world({ zoom: 0.5 }))).toBe(1);
});

describe('aiming at a point', () => {
    test('outside every cell is the whole window, such as the sidebar or the rail', () => {
        expect(aimAtPoint(100, 400, world())).toEqual({ kind: 'window' });
        expect(aimAtPoint(500, 10, world())).toEqual({ kind: 'window' });
    });

    test('in a cell without a canvas, or on bare canvas, is the view', () => {
        expect(aimAtPoint(900, 300, world())).toEqual({ kind: 'view', viewId: 'chat' });
        expect(aimAtPoint(700, 700, world({ nodes: [node('a')] }))).toEqual({ kind: 'view', viewId: 'canvas' });
    });

    test('on a node is the node, through the camera', () => {
        const nodes = [node('a', { x: 100, y: 100, w: 200, h: 100 })];
        expect(aimAtPoint(200 + 150, 40 + 150, world({ nodes }))).toEqual({ kind: 'node', viewId: 'canvas', nodeId: 'a' });
        // At 23% zoom the same node is drawn small near the cell's corner.
        expect(aimAtPoint(200 + 150, 40 + 150, world({ nodes, zoom: 0.23 }))).toEqual({ kind: 'view', viewId: 'canvas' });
        expect(aimAtPoint(200 + 40, 40 + 30, world({ nodes, zoom: 0.23 }))).toEqual({ kind: 'node', viewId: 'canvas', nodeId: 'a' });
    });

    test('where nodes overlap is the one painted on top, a group under everything', () => {
        const nodes = [
            node('frame', { kind: 'group', w: 500, h: 500 } as Partial<CanvasNode>),
            node('below', { w: 200, h: 200 }),
            node('above', { x: 50, y: 50 })
        ];

        expect(aimAtPoint(200 + 80, 40 + 80, world({ nodes, order: ['below', 'above', 'frame'] }))).toEqual({
            kind: 'node',
            viewId: 'canvas',
            nodeId: 'above'
        });
        expect(aimAtPoint(200 + 180, 40 + 180, world({ nodes, order: ['below', 'above', 'frame'] }))).toEqual({
            kind: 'node',
            viewId: 'canvas',
            nodeId: 'below'
        });
        // A group alone is no aim: its frame is not where its nodes are drawn.
        expect(aimAtPoint(200 + 400, 40 + 400, world({ nodes }))).toEqual({ kind: 'view', viewId: 'canvas' });
    });

    test('skips a node folded to its header or hidden in a folded group', () => {
        expect(aimAtPoint(250, 90, world({ nodes: [node('a', { collapsed: true })] }))).toEqual({ kind: 'view', viewId: 'canvas' });
        expect(aimAtPoint(250, 90, world({ nodes: [node('a')], hidden: ['a'] }))).toEqual({ kind: 'view', viewId: 'canvas' });
    });

    test('anywhere on a canvas with a node maximized is that node', () => {
        const nodes = [node('a'), node('b', { x: 400, y: 400 })];
        expect(aimAtPoint(700, 700, world({ nodes, maximizedId: 'a' }))).toEqual({ kind: 'node', viewId: 'canvas', nodeId: 'a' });
    });
});

describe('where an aim stands', () => {
    test('is the window, the cell, or the node as drawn and cut to its cell', () => {
        const nodes = [node('a', { x: 100, y: 100, w: 200, h: 100 }), node('edge', { x: 500, y: 0, w: 300, h: 100 })];
        const layout = world({ nodes, zoom: 0.5 });
        expect(aimBox({ kind: 'window' }, layout)).toEqual({ x: 0, y: 0, width: 1200, height: 800 });
        expect(aimBox({ kind: 'view', viewId: 'chat' }, layout)).toEqual({ x: 800, y: 40, width: 400, height: 760 });
        expect(aimBox({ kind: 'node', viewId: 'canvas', nodeId: 'a' }, layout)).toEqual({ x: 250, y: 90, width: 100, height: 50 });
        expect(aimBox({ kind: 'node', viewId: 'canvas', nodeId: 'edge' }, world({ nodes }))).toEqual({ x: 700, y: 40, width: 100, height: 100 });
    });

    test('is a bold node with the frame around it', () => {
        const bold = node('a', { kind: 'chat', x: 100, y: 100, w: 200, h: 100, accent: 'blue', accentStrength: 'bold' });
        expect(aimBox({ kind: 'node', viewId: 'canvas', nodeId: 'a' }, world({ nodes: [bold] }))).toEqual({ x: 297, y: 137, width: 206, height: 106 });
    });

    test('is nothing for a view not in a cell, a node that is gone or another node maximized', () => {
        const nodes = [node('a'), node('b')];
        expect(aimBox({ kind: 'view', viewId: 'elsewhere' }, world())).toBeNull();
        expect(aimBox({ kind: 'node', viewId: 'canvas', nodeId: 'missing' }, world({ nodes }))).toBeNull();
        expect(aimBox({ kind: 'node', viewId: 'canvas', nodeId: 'b' }, world({ nodes, maximizedId: 'a' }))).toBeNull();
        expect(aimBox({ kind: 'node', viewId: 'canvas', nodeId: 'a' }, world({ nodes, maximizedId: 'a' }))).toEqual({ x: 200, y: 40, width: 600, height: 760 });
    });
});

describe('the name of an aim', () => {
    test('is the project for the window, and the view by its name', () => {
        expect(labelOf({ kind: 'window' }, world())).toBe('Ruimte Dev');
        expect(labelOf({ kind: 'window' }, world({ project: null }))).toBe('Ruimte');
        expect(labelOf({ kind: 'view', viewId: 'chat' }, world())).toBe('Planning');
    });

    test('is a node by its title, a browser node by the title of its page unless a person named it', () => {
        const nodes = [
            node('note', { title: 'Ideas' }),
            node('page', { kind: 'browser', title: 'Browser', titleSource: 'auto' } as Partial<CanvasNode>),
            node('named', { kind: 'browser', title: 'Staging', titleSource: 'user' } as Partial<CanvasNode>)
        ];

        const pages = { page: { title: 'Pull requests', failed: false }, named: { title: 'Dashboard', failed: false } };
        expect(labelOf({ kind: 'node', viewId: 'canvas', nodeId: 'note' }, world({ nodes, pages }))).toBe('Ideas');
        expect(labelOf({ kind: 'node', viewId: 'canvas', nodeId: 'page' }, world({ nodes, pages }))).toBe('Pull requests');
        expect(labelOf({ kind: 'node', viewId: 'canvas', nodeId: 'named' }, world({ nodes, pages }))).toBe('Staging');
    });

    test('of a loose tab is what the tab is called', () => {
        expect(labelOf({ kind: 'view', viewId: 'src/main.ts' }, world())).toBe('main.ts');
        expect(labelOf({ kind: 'view', viewId: 'gone' }, world())).toBe('Ruimte');
    });

    test('of a browser view is its page, and a node without a title is called after its kind', () => {
        const views: ProjectView[] = [{ id: 'web', kind: 'browser', name: 'Browser', url: 'http://localhost:5173', titleSource: 'auto' } as ProjectView];
        expect(labelOf({ kind: 'view', viewId: 'web' }, world({ views, pages: { web: { title: 'Ruimte Site', failed: false } } }))).toBe('Ruimte Site');
        expect(
            labelOf(
                { kind: 'node', viewId: 'canvas', nodeId: 'blank' },
                world({ nodes: [node('blank', { kind: 'terminal', title: '  ' } as Partial<CanvasNode>)] })
            )
        ).toBe('Terminal');
    });
});
