import { describe, expect, test } from 'bun:test';
import type { ProjectCanvasView } from '@ruimte/contracts';
import { createCanvasStore, type CanvasState } from '@/state/canvas';
import { cameraHistoryStep } from '@/state/canvas-camera-history';
import type { CanvasPatch } from '@/state/canvas-model';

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

/* What another writer changed, as the editor takes it in. */
function external(changes: Partial<CanvasPatch>): CanvasPatch {
    return { nodes: [], texts: [], edges: [], removed: { nodes: [], texts: [], edges: [] }, order: [], layouts: null, ...changes };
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

describe('a move under way that is taken back', () => {
    test('stands where it began, with no step of its own and the redo history it found', () => {
        const store = loaded();
        store.getState().select(['n1', 't1', 'l1']);
        store.getState().moveSelected(16, 0, true);
        store.getState().settleMove();
        store.getState().undo();
        const { past, future } = store.getState();
        const before = held(store.getState());
        expect(future).toHaveLength(1);

        store.getState().moveSelected(80, 48, true);
        expect(store.getState().future).toHaveLength(0);
        store.getState().takeBackMove();

        expect(held(store.getState()).content).toEqual(before.copy);
        expect(store.getState().past).toHaveLength(past.length);
        expect(store.getState().future).toBe(future);
    });

    test('keeps what another writer changed meanwhile', () => {
        const store = loaded();
        store.getState().select(['n1']);
        store.getState().moveSelected(80, 0, true);
        const edited = { ...store.getState().nodes.n2!, body: 'written elsewhere', x: 800 };
        store.getState().applyExternal(external({ nodes: [edited], order: ['n1', 'n2'] }));
        store.getState().takeBackMove();

        expect(store.getState().nodes.n1).toMatchObject({ x: 0, y: 0 });
        expect(store.getState().nodes.n2).toMatchObject({ body: 'written elsewhere', x: 800 });
        expect(store.getState().past).toHaveLength(0);
    });

    test('brings back a redo history that knows what another writer added meanwhile', () => {
        const store = loaded();
        store.getState().select(['n1']);
        store.getState().moveSelected(16, 0, true);
        store.getState().settleMove();
        store.getState().undo();
        store.getState().select(['n1']);
        store.getState().moveSelected(80, 0, true);
        const added = { ...store.getState().nodes.n2!, id: 'n3', title: 'Note 3', x: 1200 };
        store.getState().applyExternal(external({ nodes: [added], order: ['n1', 'n2', 'n3'] }));
        store.getState().takeBackMove();

        store.getState().redo();

        expect(store.getState().nodes.n1).toMatchObject({ x: 16 });
        expect(store.getState().nodes.n3).toMatchObject({ title: 'Note 3' });
    });

    describe('with a group that reads its members off its frame', () => {
        function grouped() {
            const store = createCanvasStore();
            const view = viewWithAllKinds();
            store.getState().loadView({ ...view, nodes: [...view.nodes, { id: 'g1', kind: 'group', title: 'Group', x: 380, y: -40, w: 400, h: 320 }] }, null);
            store.getState().select(['n1']);

            return store;
        }

        test('leaves the group as the file has it', () => {
            const store = grouped();
            const group = store.getState().nodes.g1;
            store.getState().moveSelected(80, 0, true);
            expect(store.getState().nodes.g1!.memberIds).toEqual(['n2']);

            store.getState().takeBackMove();

            expect(store.getState().nodes.g1).toEqual(group);
        });

        test('keeps the members another writer gave it meanwhile', () => {
            const store = grouped();
            store.getState().moveSelected(80, 0, true);
            store.getState().applyExternal(external({ nodes: [{ ...store.getState().nodes.g1!, memberIds: ['n2', 'n1'] }], order: ['n1', 'n2', 'g1'] }));

            store.getState().takeBackMove();

            expect(store.getState().nodes.g1!.memberIds).toEqual(['n2', 'n1']);
        });

        test('leaves the group as the file has it under a step another edit made since', () => {
            const store = grouped();
            const group = store.getState().nodes.g1;
            store.getState().moveSelected(80, 0, true);
            store.getState().addText({ x: 900, y: 900 });

            store.getState().takeBackMove();
            store.getState().undo();

            expect(store.getState().nodes.g1).toEqual(group);
        });
    });

    test('leaves a step another edit made since, and undoing that one does not bring the move back', () => {
        const store = loaded();
        store.getState().select(['n1']);
        store.getState().moveSelected(80, 0, true);
        store.getState().addText({ x: 900, y: 900 });
        const { texts } = store.getState();
        expect(store.getState().past).toHaveLength(2);

        store.getState().takeBackMove();

        expect(store.getState().nodes.n1).toMatchObject({ x: 0, y: 0 });
        expect(store.getState().texts).toEqual(texts);
        expect(store.getState().past).toHaveLength(1);

        store.getState().undo();

        expect(store.getState().nodes.n1).toMatchObject({ x: 0, y: 0 });
        expect(Object.keys(store.getState().texts)).toEqual(['t1']);
        expect(store.getState().past).toHaveLength(0);
    });

    describe('of a group another writer gives a member meanwhile', () => {
        function carrying() {
            const store = createCanvasStore();
            const view = viewWithAllKinds();
            store
                .getState()
                .loadView(
                    { ...view, nodes: [...view.nodes, { id: 'g1', kind: 'group', title: 'Group', x: -40, y: -40, w: 400, h: 320, memberIds: ['n1'] }] },
                    null
                );
            store.getState().select(['g1']);
            store.getState().moveSelected(80, 0, true);

            return store;
        }

        /* The group as another writer saved it, holding `members`, beside the nodes that writer moved. */
        function joined(store: ReturnType<typeof carrying>, members: string[], moved: Record<string, number> = {}): CanvasPatch {
            const { nodes } = store.getState();

            return external({ nodes: [{ ...nodes.g1!, memberIds: members }, ...Object.entries(moved).map(([id, x]) => ({ ...nodes[id]!, x }))] });
        }

        test('puts the member back where the move picked it up', () => {
            const store = carrying();
            store.getState().applyExternal(joined(store, ['n1', 'n2']));
            store.getState().moveSelected(80, 0, false);
            expect(store.getState().nodes.n2).toMatchObject({ x: 480, y: 0 });

            store.getState().takeBackMove();

            expect(store.getState().nodes.n1).toMatchObject({ x: 0, y: 0 });
            expect(store.getState().nodes.n2).toMatchObject({ x: 400, y: 0 });
            expect(store.getState().nodes.g1).toMatchObject({ x: -40, y: -40, memberIds: ['n1', 'n2'] });
        });

        test('leaves the member where that writer put it', () => {
            const store = carrying();
            store.getState().applyExternal(joined(store, ['n1', 'n2'], { n2: 800 }));

            store.getState().takeBackMove();

            expect(store.getState().nodes.n2).toMatchObject({ x: 800, y: 0 });
        });

        test('puts the member back there after carrying it', () => {
            const store = carrying();
            store.getState().applyExternal(joined(store, ['n1', 'n2'], { n2: 800 }));
            store.getState().moveSelected(80, 0, false);

            store.getState().takeBackMove();

            expect(store.getState().nodes.n2).toMatchObject({ x: 800, y: 0 });
        });

        test('puts back a member that left again', () => {
            const store = carrying();
            store.getState().applyExternal(joined(store, ['n1', 'n2']));
            store.getState().moveSelected(80, 0, false);
            store.getState().applyExternal(joined(store, ['n1']));
            store.getState().moveSelected(80, 0, false);
            expect(store.getState().nodes.n2).toMatchObject({ x: 480, y: 0 });

            store.getState().takeBackMove();

            expect(store.getState().nodes.n2).toMatchObject({ x: 400, y: 0 });
        });
    });

    test('changes nothing when no move is under way', () => {
        const store = loaded();
        store.getState().select(['n1']);
        store.getState().moveSelected(16, 0, true);
        store.getState().settleMove();
        const before = store.getState();

        store.getState().takeBackMove();

        expect(store.getState()).toBe(before);
    });
});

describe('what lands from outside on an empty canvas', () => {
    const far = { id: 'far', kind: 'note' as const, title: 'Far', body: '', x: 5000, y: 5000, w: 320, h: 240 };

    function empty() {
        const store = createCanvasStore();
        store.getState().setViewport({ w: 800, h: 600 });
        store.getState().loadView({ ...viewWithAllKinds(), id: 'empty', nodes: [], texts: [], lines: [] }, null);

        return store;
    }

    test('is fitted once, which is no place to step back from', () => {
        const store = empty();
        expect(store.getState().viewCamera()).toBeNull();

        store.getState().applyExternal(external({ nodes: [far], order: ['far'] }));
        const fitted = store.getState().camera;
        expect(fitted).toEqual({ x: -4760, y: -4820, zoom: 1 });
        expect(cameraHistoryStep(store.getState(), -1)).toBeNull();

        store.getState().applyExternal(external({ nodes: [{ ...far, id: 'farther', x: 9000 }], order: ['far', 'farther'] }));
        expect(store.getState().camera).toBe(fitted);
    });

    test('leaves the camera where a person put it', () => {
        const store = empty();
        store.getState().panBy(30, 40);
        store.getState().applyExternal(external({ nodes: [far], order: ['far'] }));
        expect(store.getState().camera).toEqual({ x: 30, y: 40, zoom: 1 });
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
