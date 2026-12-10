import { describe, expect, test } from 'bun:test';
import type { ProjectCanvasView } from '@ruimte/contracts';
import { createCanvasStore, type CanvasState } from '@/state/canvas';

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

function loaded() {
    const store = createCanvasStore();
    store.getState().loadView(viewWithAllKinds(), null);

    return store;
}

/* A state as a subscriber held it, beside a copy of what it said then: a gesture may never write into one it handed out. */
function held(state: CanvasState) {
    const content = { nodes: state.nodes, texts: state.texts, lines: state.lines };

    return { content, copy: structuredClone(content) };
}

describe('a gesture leaves every state it handed out as it was', () => {
    test('a move of a node, a text and a line together', () => {
        const store = loaded();
        store.getState().select(['n1', 't1', 'l1']);
        const before = held(store.getState());

        store.getState().moveSelected(16, 32, true);
        const during = held(store.getState());

        expect(store.getState().nodes.n1).toMatchObject({ x: 16, y: 32 });
        expect(store.getState().nodes.n2).toMatchObject({ x: 400, y: 0 });
        expect(store.getState().texts.t1).toMatchObject({ x: 16, y: 432 });
        expect(store.getState().lines.l1).toMatchObject({ x: 16, y: 632, endX: 216, endY: 632 });
        expect(before.content).toEqual(before.copy);

        store.getState().moveSelected(16, 0, false);
        store.getState().settleMove();

        expect(store.getState().nodes.n1).toMatchObject({ x: 32, y: 32 });
        expect(before.content).toEqual(before.copy);
        expect(during.content).toEqual(during.copy);

        store.getState().undo();

        expect(held(store.getState()).copy).toEqual(before.copy);
    });

    test('a move of a node alone leaves the texts and the lines where they stand', () => {
        const store = loaded();
        store.getState().select(['n1']);
        const before = held(store.getState());

        store.getState().moveSelected(16, 32, true);
        store.getState().settleMove();

        expect(store.getState().nodes.n1).toMatchObject({ x: 16, y: 32 });
        expect(store.getState().texts).toEqual(before.copy.texts);
        expect(store.getState().lines).toEqual(before.copy.lines);
        expect(before.content).toEqual(before.copy);
    });

    test('a gap move, and one taken back', () => {
        const store = loaded();

        expect(store.getState().beginGapMove(['n2'], ['n1'])).toBe(true);

        const before = held(store.getState());
        store.getState().moveGapNodes({ n2: { x: 32, y: 0 } });
        const during = held(store.getState());

        expect(store.getState().nodes.n2).toMatchObject({ x: 432, y: 0 });
        expect(before.content).toEqual(before.copy);

        store.getState().endGapMove(true);

        expect(held(store.getState()).copy).toEqual(before.copy);
        expect(during.content).toEqual(during.copy);
    });
});

test('setGesturing tells no subscriber what it already knows', () => {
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
