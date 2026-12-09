import { describe, expect, test } from 'bun:test';
import type { ProjectCanvasView } from '@ruimte/contracts';
import { createCanvasStore } from '@/state/canvas';

function viewWithAllKinds(): ProjectCanvasView {
    return {
        kind: 'canvas',
        id: 'main',
        name: 'Main',
        nodes: [
            { id: 'n1', kind: 'note', title: 'Note 1', body: '', x: 0, y: 0, w: 320, h: 240 },
            { id: 'n2', kind: 'note', title: 'Note 2', body: '', x: 400, y: 0, w: 320, h: 240 }
        ],
        texts: [{ id: 't1', x: 0, y: 400, text: 'Label', size: 18 }],
        lines: [{ id: 'l1', x: 0, y: 600, endX: 200, endY: 600, stroke: 'ink', strokeWidth: 2, strokeStyle: 'solid' }],
        edges: [],
        layouts: []
    };
}

describe('lazy cloning in canvas gesture slice', () => {
    test('moving a node only clones nodes and preserves texts and lines references', () => {
        const store = createCanvasStore();
        store.getState().loadView(viewWithAllKinds(), null);
        store.getState().select(['n1']);

        const before = store.getState();
        store.getState().moveSelected(16, 32, true);
        const afterFirst = store.getState();

        expect(afterFirst.nodes).not.toBe(before.nodes);
        expect(afterFirst.nodes.n1).toMatchObject({ x: 16, y: 32 });
        expect(afterFirst.nodes.n2).toBe(before.nodes.n2);
        expect(afterFirst.texts).toBe(before.texts);
        expect(afterFirst.lines).toBe(before.lines);

        store.getState().moveSelected(16, 0, false);
        const afterSecond = store.getState();

        expect(afterSecond.nodes.n1).toMatchObject({ x: 32, y: 32 });
        expect(afterSecond.texts).toBe(before.texts);
        expect(afterSecond.lines).toBe(before.lines);

        store.getState().settleMove();
        const afterSettle = store.getState();

        expect(afterSettle.texts).toBe(before.texts);
        expect(afterSettle.lines).toBe(before.lines);
    });

    test('moving a text only clones texts and preserves nodes and lines references', () => {
        const store = createCanvasStore();
        store.getState().loadView(viewWithAllKinds(), null);
        store.getState().select(['t1']);

        const before = store.getState();
        store.getState().moveSelected(16, 16, true);
        const after = store.getState();

        expect(after.texts).not.toBe(before.texts);
        expect(after.texts.t1).toMatchObject({ x: 16, y: 416 });
        expect(after.nodes).toBe(before.nodes);
        expect(after.lines).toBe(before.lines);
    });

    test('moving a line only clones lines and preserves nodes and texts references', () => {
        const store = createCanvasStore();
        store.getState().loadView(viewWithAllKinds(), null);
        store.getState().select(['l1']);

        const before = store.getState();
        store.getState().moveSelected(16, 16, true);
        const after = store.getState();

        expect(after.lines).not.toBe(before.lines);
        expect(after.lines.l1).toMatchObject({ x: 16, y: 616, endX: 216, endY: 616 });
        expect(after.nodes).toBe(before.nodes);
        expect(after.texts).toBe(before.texts);
    });

    test('gap move on nodes preserves texts and lines references', () => {
        const store = createCanvasStore();
        store.getState().loadView(viewWithAllKinds(), null);

        expect(store.getState().beginGapMove(['n2'], ['n1'])).toBe(true);
        const before = store.getState();
        store.getState().moveGapNodes({ n2: { x: 32, y: 0 } });
        const during = store.getState();

        expect(during.nodes.n2).toMatchObject({ x: 432, y: 0 });
        expect(during.texts).toBe(before.texts);
        expect(during.lines).toBe(before.lines);

        store.getState().endGapMove(false);
        const after = store.getState();

        expect(after.texts).toBe(before.texts);
        expect(after.lines).toBe(before.lines);
    });

    test('setGesturing is a no-op when the flag is unchanged', () => {
        const store = createCanvasStore();
        let notifications = 0;
        const unsubscribe = store.subscribe(() => {
            notifications++;
        });

        store.getState().setGesturing(false);
        expect(notifications).toBe(0);

        store.getState().setGesturing(true);
        expect(notifications).toBe(1);

        store.getState().setGesturing(true);
        expect(notifications).toBe(1);

        unsubscribe();
    });
});
