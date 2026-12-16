import { describe, expect, spyOn, test } from 'bun:test';
import type { ProjectCanvasView } from '@ruimte/contracts';
import type { Rect } from '@/canvas-model/math';
import { createCanvasStore, type CanvasNode, type Edge, type TextElement } from '@/state/canvas';
import { edgeLines, fixedSides, textRect } from '@/state/edge-lines';
import * as edgeRoute from './edge-route';
import { lineRoutes } from './line-routes';

function node(id: string, x: number, y: number, w = 200, h = 100): CanvasNode {
    return { id, kind: 'terminal', title: id, x, y, w, h };
}

function view(
    nodes: CanvasNode[],
    edges: Edge[] = [
        { id: 'e1', from: 'a', to: 'b' },
        { id: 'e2', from: 'b', to: 'a' }
    ]
): ProjectCanvasView {
    return {
        kind: 'canvas',
        id: 'view',
        name: 'Canvas',
        nodes,
        texts: [],
        edges,
        layouts: []
    };
}

function routesOf(store: ReturnType<typeof createCanvasStore>) {
    const { edges, nodes, texts, hidden } = store.getState();
    return lineRoutes(edges, nodes, texts, hidden);
}

/* Independent cold oracle computing every route directly via `routeEdge` / `selfRoute`. */
function coldRoutes(
    edges: readonly Edge[],
    nodes: Record<string, CanvasNode>,
    texts: Record<string, TextElement>,
    hidden: Set<string>
): Map<string, edgeRoute.EdgeRoute> {
    const rectOf = (id: string): Rect | null => (hidden.has(id) ? null : nodes[id] ? nodes[id] : texts[id] ? textRect(texts[id]) : null);
    const obstacles: edgeRoute.Obstacle[] = Object.values(nodes)
        .filter((entry) => entry.kind !== 'group' && !hidden.has(entry.id))
        .map(({ id, x, y, w, h }) => ({ id, x, y, w, h }));
    const routes = new Map<string, edgeRoute.EdgeRoute>();

    for (const line of edgeLines(edges)) {
        const a = rectOf(line.edge.from);
        const b = rectOf(line.edge.to);

        if (!a || !b) {
            continue;
        }

        const sides = fixedSides(line);
        const route =
            line.edge.from === line.edge.to
                ? edgeRoute.selfRoute(a)
                : edgeRoute.routeEdge(
                      a,
                      b,
                      obstacles.filter((obstacle) => obstacle.id !== line.edge.from && obstacle.id !== line.edge.to),
                      sides
                  );
        routes.set(line.edge.id, route);
    }

    return routes;
}

function expectMatchesCold(
    actual: Map<string, edgeRoute.EdgeRoute>,
    edges: readonly Edge[],
    nodes: Record<string, CanvasNode>,
    texts: Record<string, TextElement> = {},
    hidden: Set<string> = new Set()
): void {
    const expected = coldRoutes(edges, nodes, texts, hidden);

    expect([...actual.keys()]).toEqual([...expected.keys()]);

    for (const [id, route] of expected) {
        expect(actual.get(id)).toEqual(route);
    }
}

function byId(nodes: readonly CanvasNode[]): Record<string, CanvasNode> {
    return Object.fromEntries(nodes.map((entry) => [entry.id, entry]));
}

describe('the routes of the lines on a canvas', () => {
    test('are not found again for a pan or a zoom', () => {
        const store = createCanvasStore();
        store.getState().loadView(view([node('a', 0, 0), node('b', 600, 0), node('between', 300, -20)]), null);
        const before = routesOf(store);
        expect([...before.routes.keys()]).toEqual(['e1']);

        store.getState().panBy(120, -40);
        store.getState().zoomAt(1.5, { x: 10, y: 10 });
        expect(routesOf(store)).toBe(before);
    });

    test('are found again once a node moves', () => {
        const store = createCanvasStore();
        store.getState().loadView(view([node('a', 0, 0), node('b', 600, 0)]), null);
        const before = routesOf(store);

        store.getState().select(['b']);
        store.getState().moveSelected(0, 300, true);
        const after = routesOf(store);
        expect(after).not.toBe(before);
        expect(after.routes.get('e1')).not.toEqual(before.routes.get('e1'));
    });

    test('keep every route when a node changes what it says and not where it stands', () => {
        const store = createCanvasStore();
        store.getState().loadView(view([node('a', 0, 0), node('b', 600, 0), node('between', 300, -20)]), null);
        const before = routesOf(store);

        store.getState().renameNode('between', 'Renamed');
        const after = routesOf(store);
        expect(after).not.toBe(before);
        expect(after.routes.get('e1')).toBe(before.routes.get('e1')!);
        expect(after.lines[0]).toBe(before.lines[0]!);
    });

    test('hand back the route a line had when a node arrives that it does not pass', () => {
        const store = createCanvasStore();
        store.getState().loadView(view([node('a', 0, 0), node('b', 600, 0)]), null);
        const before = routesOf(store);

        const far = node('far', 4000, 4000);
        store
            .getState()
            .applyExternal({ nodes: [far], texts: [], edges: [], removed: { nodes: [], texts: [], edges: [] }, order: ['a', 'b', 'far'], layouts: null });
        expect(routesOf(store).routes.get('e1')).toBe(before.routes.get('e1')!);
    });

    test('match cold routing byte-for-byte across single-node drag while skipping untouched edges', () => {
        const routed = spyOn(edgeRoute, 'routePreparedEdge');

        try {
            const edges: Edge[] = [
                { id: 'e-near', from: 'a', to: 'b' },
                { id: 'e-near-back', from: 'b', to: 'a' },
                { id: 'e-fixed', from: 'a', to: 'c', fromSide: 'bottom', toSide: 'top' },
                { id: 'e-self', from: 'a', to: 'a' },
                { id: 'e-far-1', from: 'f1', to: 'f2' },
                { id: 'e-far-2', from: 'f3', to: 'f4' },
                { id: 'e-far-3', from: 'f5', to: 'f6' }
            ];
            let nodes = byId([
                node('a', 0, 0, 100, 100),
                node('b', 500, 0, 100, 100),
                node('c', 0, 320, 100, 100),
                node('mover', 250, -300, 100, 100),
                node('f1', 3000, 0, 100, 100),
                node('f2', 3500, 0, 100, 100),
                node('f3', 3000, 400, 100, 100),
                node('f4', 3500, 520, 100, 100),
                node('f5', 3000, 900, 100, 100),
                node('f6', 3500, 900, 100, 100)
            ]);
            const texts: Record<string, TextElement> = {};
            const hidden = new Set<string>();

            const initial = lineRoutes(edges, nodes, texts, hidden);
            expectMatchesCold(initial.routes, edges, nodes, texts, hidden);

            // Drag `mover` down into the middle of `e-near`, across it, and back out the bottom.
            for (const y of [-120, -20, 20, 120, 400]) {
                routed.mockClear();
                nodes = { ...nodes, mover: { ...nodes.mover!, y } };
                const step = lineRoutes(edges, nodes, texts, hidden);

                expectMatchesCold(step.routes, edges, nodes, texts, hidden);
                // Far untouched edges are never re-routed and keep exact object identity.
                expect(step.routes.get('e-far-1')).toBe(initial.routes.get('e-far-1')!);
                expect(step.routes.get('e-far-2')).toBe(initial.routes.get('e-far-2')!);
                expect(step.routes.get('e-far-3')).toBe(initial.routes.get('e-far-3')!);
                expect(step.routes.get('e-self')).toBe(initial.routes.get('e-self')!);
                expect(routed.mock.calls.length).toBeLessThanOrEqual(2);
            }

            // Drag an endpoint of `e-near` (`b`); only `e-near` is touched.
            routed.mockClear();
            nodes = { ...nodes, b: { ...nodes.b!, y: 180 } };
            const movedEnd = lineRoutes(edges, nodes, texts, hidden);

            expectMatchesCold(movedEnd.routes, edges, nodes, texts, hidden);
            expect(routed.mock.calls.length).toBeLessThanOrEqual(1);
            expect(movedEnd.routes.get('e-far-1')).toBe(initial.routes.get('e-far-1')!);
            expect(movedEnd.routes.get('e-far-2')).toBe(initial.routes.get('e-far-2')!);
            expect(movedEnd.routes.get('e-far-3')).toBe(initial.routes.get('e-far-3')!);
        } finally {
            routed.mockRestore();
        }
    });

    test('match cold routing across obstacle add, remove, resize, hide, and overlapping detours', () => {
        const routed = spyOn(edgeRoute, 'routePreparedEdge');

        try {
            const edges: Edge[] = [
                { id: 'e-main', from: 'a', to: 'b' },
                { id: 'e-overlap', from: 'a2', to: 'b2' },
                { id: 'e-far', from: 'f1', to: 'f2' }
            ];
            // A tall blocker (800px high, beyond DETOUR_ROOM) plus a top blocker that forces the route under the bottom.
            let nodes = byId([
                node('a', 0, 0, 100, 100),
                node('b', 400, 0, 100, 100),
                node('a2', 0, 140, 100, 100),
                node('b2', 400, 140, 100, 100),
                node('tall', 200, -350, 100, 800),
                node('cap', 150, -400, 200, 50),
                node('f1', 4000, 4000, 100, 100),
                node('f2', 4500, 4000, 100, 100)
            ]);
            const texts: Record<string, TextElement> = {};
            let hidden = new Set<string>();

            const initial = lineRoutes(edges, nodes, texts, hidden);
            expectMatchesCold(initial.routes, edges, nodes, texts, hidden);

            // Remove `cap`: even though `cap` sits > DETOUR_ROOM above `a` and `b`, removing it frees the top sidestep around `tall`.
            routed.mockClear();
            const { cap: _removedCap, ...withoutCap } = nodes;
            nodes = withoutCap;
            const afterRemove = lineRoutes(edges, nodes, texts, hidden);

            expectMatchesCold(afterRemove.routes, edges, nodes, texts, hidden);
            expect(afterRemove.routes.get('e-main')).not.toEqual(initial.routes.get('e-main'));
            expect(afterRemove.routes.get('e-far')).toBe(initial.routes.get('e-far')!);
            expect(routed.mock.calls.length).toBeLessThanOrEqual(2);

            // Add a new obstacle inside the detour area.
            routed.mockClear();
            nodes = { ...nodes, extra: node('extra', 200, -420, 100, 80) };
            const afterAdd = lineRoutes(edges, nodes, texts, hidden);

            expectMatchesCold(afterAdd.routes, edges, nodes, texts, hidden);
            expect(afterAdd.routes.get('e-far')).toBe(initial.routes.get('e-far')!);
            expect(routed.mock.calls.length).toBeLessThanOrEqual(2);

            // Resize `tall` smaller so a direct route opens up.
            routed.mockClear();
            nodes = { ...nodes, tall: { ...nodes.tall!, y: 200, h: 100 } };
            const afterResize = lineRoutes(edges, nodes, texts, hidden);

            expectMatchesCold(afterResize.routes, edges, nodes, texts, hidden);
            expect(afterResize.routes.get('e-far')).toBe(initial.routes.get('e-far')!);
            expect(routed.mock.calls.length).toBeLessThanOrEqual(2);

            // Hide an obstacle blocking a route and unhide it again.
            nodes = { ...nodes, mid: node('mid', 200, 0, 100, 100) };
            const withMid = lineRoutes(edges, nodes, texts, hidden);
            expectMatchesCold(withMid.routes, edges, nodes, texts, hidden);

            routed.mockClear();
            hidden = new Set(['mid']);
            const withMidHidden = lineRoutes(edges, nodes, texts, hidden);

            expectMatchesCold(withMidHidden.routes, edges, nodes, texts, hidden);
            expect(withMidHidden.routes.get('e-main')).not.toEqual(withMid.routes.get('e-main'));
            expect(withMidHidden.routes.get('e-far')).toBe(initial.routes.get('e-far')!);
        } finally {
            routed.mockRestore();
        }
    });

    test('stay exact when calls from another canvas interleave or port hints change', () => {
        const edgesA: Edge[] = [{ id: 'ea', from: 'a', to: 'b' }];
        const nodesA1 = byId([node('a', 0, 0, 100, 100), node('b', 400, 0, 100, 100), node('wall', 200, 0, 100, 100)]);
        const nodesA2 = byId([node('a', 0, 0, 100, 100), node('b', 400, 0, 100, 100)]);

        const edgesB: Edge[] = [{ id: 'eb', from: 'x', to: 'y' }];
        const nodesB = byId([node('x', 0, 0, 100, 100), node('y', 400, 0, 100, 100)]);

        const texts: Record<string, TextElement> = {};
        const hidden = new Set<string>();

        const firstA = lineRoutes(edgesA, nodesA1, texts, hidden);
        expectMatchesCold(firstA.routes, edgesA, nodesA1, texts, hidden);

        // Interleave a different canvas that does not contain `wall`.
        const firstB = lineRoutes(edgesB, nodesB, texts, hidden);
        expectMatchesCold(firstB.routes, edgesB, nodesB, texts, hidden);

        // Return to canvas A with `wall` removed; it must recompute instead of trusting B's snapshot.
        const secondA = lineRoutes(edgesA, nodesA2, texts, hidden);
        expectMatchesCold(secondA.routes, edgesA, nodesA2, texts, hidden);
        expect(secondA.routes.get('ea')).not.toEqual(firstA.routes.get('ea'));

        // Adding a reverse edge with a fixed port changes `fixedSides` on the kept primary edge.
        const pairedEdges: Edge[] = [edgesA[0]!, { id: 'ea-back', from: 'b', to: 'a', toSide: 'top' }];
        const paired = lineRoutes(pairedEdges, nodesA2, texts, hidden);
        expectMatchesCold(paired.routes, pairedEdges, nodesA2, texts, hidden);
        expect(paired.routes.get('ea')?.fromSide).toBe('top');
    });

    test('search for no route when two canvases take a title in turn', () => {
        const routed = spyOn(edgeRoute, 'routePreparedEdge');

        try {
            const edgesA: Edge[] = [{ id: 'turn-a', from: 'a', to: 'b' }];
            const edgesB: Edge[] = [{ id: 'turn-b', from: 'x', to: 'y' }];
            let nodesA = byId([node('a', 0, 0), node('b', 600, 0), node('wall', 300, 0)]);
            let nodesB = byId([node('x', 0, 0), node('y', 600, 300)]);
            const texts: Record<string, TextElement> = {};
            const hidden = new Set<string>();

            const firstA = lineRoutes(edgesA, nodesA, texts, hidden);
            const firstB = lineRoutes(edgesB, nodesB, texts, hidden);
            routed.mockClear();

            for (const title of ['one', 'two', 'three']) {
                nodesA = { ...nodesA, a: { ...nodesA.a!, title } };
                expect(lineRoutes(edgesA, nodesA, texts, hidden).routes.get('turn-a')).toBe(firstA.routes.get('turn-a')!);

                nodesB = { ...nodesB, x: { ...nodesB.x!, title } };
                expect(lineRoutes(edgesB, nodesB, texts, hidden).routes.get('turn-b')).toBe(firstB.routes.get('turn-b')!);
            }

            expect(routed.mock.calls.length).toBe(0);

            // A wall that leaves canvas A after canvas B was routed still moves the line of A.
            const { wall: _wall, ...withoutWall } = nodesA;
            const afterWall = lineRoutes(edgesA, withoutWall, texts, hidden);

            expectMatchesCold(afterWall.routes, edgesA, withoutWall, texts, hidden);
            expect(afterWall.routes.get('turn-a')).not.toEqual(firstA.routes.get('turn-a'));
        } finally {
            routed.mockRestore();
        }
    });
});
