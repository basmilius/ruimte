import { describe, expect, test } from 'bun:test';
import type { DiagramDocument, DiagramNode } from '@ruimte/contracts';
import { createDiagramStore, DIAGRAM_HISTORY_LIMIT } from './diagram';

const document: DiagramDocument = {
    version: 1,
    rev: 3,
    meta: { title: 'Wire', direction: 'right' },
    nodes: [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' }
    ],
    groups: [],
    edges: [{ from: 'a', to: 'b' }]
};

describe('the diagram store', () => {
    test('a diagram with no stored camera is fitted the moment it has a size', () => {
        const store = createDiagramStore();
        store.getState().load('view-1', document, null);
        expect(store.getState().pendingCamera).toEqual({ kind: 'fit' });
        store.getState().setViewport({ w: 800, h: 600 });
        expect(store.getState().pendingCamera).toBeNull();
        expect(store.getState().layout.nodes.map((box) => box.id)).toEqual(['a', 'b']);
        const { x, y, zoom } = store.getState().camera;
        expect(zoom).toBeGreaterThan(0);
        for (const box of store.getState().layout.nodes) {
            expect(x + box.x * zoom).toBeGreaterThanOrEqual(0);
            expect(y + box.y * zoom).toBeGreaterThanOrEqual(0);
            expect(x + (box.x + box.w) * zoom).toBeLessThanOrEqual(800);
            expect(y + (box.y + box.h) * zoom).toBeLessThanOrEqual(600);
        }

        // An empty diagram ends the wait instead of holding it.
        store.getState().load('view-1', { ...document, nodes: [], edges: [] }, null);
        expect(store.getState().pendingCamera).toBeNull();
    });

    test('a stored camera waits for a size and is handed back as it came', () => {
        const store = createDiagramStore();
        store.getState().load('view-1', document, { camera: { center: { x: 10, y: 20 }, zoom: 2 }, focusedNodeId: null });
        expect(store.getState().viewCamera()).toEqual({ center: { x: 10, y: 20 }, zoom: 2 });
        expect(store.getState().pendingCamera).toEqual({ kind: 'view', view: { center: { x: 10, y: 20 }, zoom: 2 } });
        store.getState().setViewport({ w: 800, h: 600 });
        expect(store.getState().pendingCamera).toBeNull();
        expect(store.getState().camera).toEqual({ x: 380, y: 260, zoom: 2 });
    });

    test('a document from disk replaces the graph and its layout, and leaves the camera alone', () => {
        const store = createDiagramStore();
        store.getState().load('view-1', document, null);
        store.getState().setViewport({ w: 800, h: 600 });
        const camera = store.getState().camera;
        store.getState().applyDocument({ ...document, rev: 4, nodes: [{ id: 'z', label: 'Z' }], edges: [] });
        expect(store.getState().layout.nodes.map((box) => box.id)).toEqual(['z']);
        expect(store.getState().rev).toBe(4);
        expect(store.getState().camera).toBe(camera);
    });

    test('the first content of an empty diagram is fitted, and what lands after it moves nothing', () => {
        const empty = { ...document, nodes: [], edges: [] };
        const store = createDiagramStore();
        store.getState().load('view-1', empty, null);
        store.getState().setViewport({ w: 800, h: 600 });
        // Nothing to come back to, or the camera of an empty diagram would win from the fit at the next open.
        expect(store.getState().viewCamera()).toBeNull();

        store.getState().applyDocument({ ...empty, rev: 4 });
        store.getState().applyDocument({ ...document, rev: 5 });
        const fitted = store.getState().camera;
        const opened = createDiagramStore();
        opened.getState().setViewport({ w: 800, h: 600 });
        opened.getState().load('view-1', document, null);
        expect(fitted).toEqual(opened.getState().camera);
        expect(store.getState().viewCamera()).not.toBeNull();

        store.getState().applyDocument({ ...document, rev: 6, nodes: [...document.nodes, { id: 'c', label: 'C' }] });
        expect(store.getState().camera).toBe(fitted);
        store.getState().applyDocument({ ...empty, rev: 7 });
        store.getState().applyDocument({ ...document, rev: 8 });
        expect(store.getState().camera).toBe(fitted);
    });

    test('a person who moved the camera of an empty diagram keeps it there', () => {
        const store = createDiagramStore();
        store.getState().load('view-1', { ...document, nodes: [], edges: [] }, null);
        store.getState().setViewport({ w: 800, h: 600 });
        store.getState().panBy(30, 40);
        store.getState().applyDocument({ ...document, rev: 4 });
        expect(store.getState().camera).toEqual({ x: 30, y: 40, zoom: 1 });
    });

    test('replacing the content counts an edit and lays it out again', () => {
        const store = createDiagramStore();
        store.getState().load('view-1', document, null);
        store.getState().replaceContent({ ...store.getState().content, nodes: [...document.nodes, { id: 'c', label: 'C' }] });
        expect(store.getState().edits).toBe(1);
        expect(store.getState().layout.nodes).toHaveLength(3);
    });
});

function doc(rev: number, ...nodes: DiagramNode[]): DiagramDocument {
    return {
        version: 1,
        rev,
        meta: { title: '', direction: 'right' },
        nodes,
        groups: [],
        edges: [{ from: 'a', to: 'b' }]
    };
}

function loaded() {
    const store = createDiagramStore((callback) => callback());
    store.getState().load('view-1', doc(3, { id: 'a', label: 'Client' }, { id: 'b', label: 'Daemon' }), null);
    return store;
}

function nodeOf(store: ReturnType<typeof loaded>, id: string): DiagramNode {
    return store.getState().content.nodes.find((node) => node.id === id)!;
}

describe('the handles of the diagram store', () => {
    test('dragging a node writes whole numbers into pos, and the layout puts the box there', () => {
        const store = loaded();
        store.getState().moveNode('b', [400.4, 219.6], true);
        expect(nodeOf(store, 'b').pos).toEqual([400, 220]);
        expect(store.getState().layout.nodes.find((box) => box.id === 'b')).toMatchObject({ x: 400, y: 220, pinned: true });
        expect(store.getState().edits).toBe(1);
    });

    test('a drag is one step back, however many moves it took', () => {
        const store = loaded();
        store.getState().moveNode('b', [100, 100], true);
        store.getState().moveNode('b', [140, 120], false);
        store.getState().moveNode('b', [180, 140], false);
        expect(store.getState().past).toHaveLength(1);
        expect(store.getState().edits).toBe(3);
        store.getState().undo();
        expect(nodeOf(store, 'b').pos).toBeUndefined();
    });

    test('resetting a position hands the node back to the layout, and does nothing on a node that has none', () => {
        const store = loaded();
        store.getState().resetPosition('a');
        expect(store.getState().edits).toBe(0);
        store.getState().moveNode('a', [500, 500], true);
        store.getState().resetPosition('a');
        expect('pos' in nodeOf(store, 'a')).toBe(false);
        expect(store.getState().layout.nodes.find((box) => box.id === 'a')?.pinned).toBe(false);
    });

    test('undo and redo step through every handle and count as edits, so the client saves them', () => {
        const store = loaded();
        store.getState().moveNode('a', [40, 40], true);
        store.getState().resetPosition('a');
        store.getState().undo();
        expect(nodeOf(store, 'a').pos).toEqual([40, 40]);
        store.getState().undo();
        expect('pos' in nodeOf(store, 'a')).toBe(false);
        store.getState().redo();
        expect(nodeOf(store, 'a').pos).toEqual([40, 40]);
        expect(store.getState().future).toHaveLength(1);
        expect(store.getState().edits).toBe(5);
        // A new change after an undo drops the steps that were ahead of it.
        store.getState().moveNode('a', [0, 0], true);
        expect(store.getState().future).toHaveLength(0);
    });

    test('a drag lays the graph out once a frame at most, from where the node is by then', () => {
        const frames: (() => void)[] = [];
        const store = createDiagramStore((callback) => frames.push(callback));
        store.getState().load('view-1', doc(3, { id: 'a', label: 'Client' }, { id: 'b', label: 'Daemon' }), null);
        const before = store.getState().layout;
        for (let step = 0; step < 10; step++) {
            store.getState().moveNode('b', [100 + step * 10, 100], step === 0);
        }
        expect(frames).toHaveLength(1);
        expect(store.getState().layout).toBe(before);
        expect(nodeOf(store, 'b').pos).toEqual([190, 100]);

        frames.shift()!();
        expect(store.getState().layout.nodes.find((box) => box.id === 'b')).toMatchObject({ x: 190, y: 100 });
        store.getState().moveNode('b', [200, 100], false);
        expect(frames).toHaveLength(1);
    });

    test('a frame that comes after an undo leaves the layout of the undo alone', () => {
        const frames: (() => void)[] = [];
        const store = createDiagramStore((callback) => frames.push(callback));
        store.getState().load('view-1', doc(3, { id: 'a', label: 'Client' }, { id: 'b', label: 'Daemon' }), null);
        store.getState().moveNode('b', [300, 300], true);
        store.getState().undo();
        const undone = store.getState().layout;
        frames.shift()!();
        expect(store.getState().layout).toBe(undone);
    });

    test('the history keeps its limit, and a document from disk starts it over', () => {
        const store = loaded();
        for (let i = 0; i < DIAGRAM_HISTORY_LIMIT + 5; i++) {
            store.getState().moveNode('a', [i * 10, 0], true);
        }
        expect(store.getState().past).toHaveLength(DIAGRAM_HISTORY_LIMIT);
        store.getState().applyDocument(doc(9, { id: 'a', label: 'Client' }));
        expect(store.getState().past).toHaveLength(0);
        expect(store.getState().future).toHaveLength(0);
    });
});
