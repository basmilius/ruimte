import { beforeEach, describe, expect, test } from 'bun:test';
import type { DrawingDocument, DrawingElement } from '@ruimte/contracts';
import { createDrawingStore, focusedDrawing, withStyle } from './drawing';

/* Every test here is about one editor, and with no workspace open that is the module's own. */
function drawing() {
    return focusedDrawing().getState();
}

function rect(id: string, x = 0, y = 0): DrawingElement {
    return { kind: 'rect', id, x, y, w: 100, h: 60, stroke: 'ink', strokeWidth: 2, seed: 1 };
}

function text(id: string, value = 'hello'): DrawingElement {
    return {
        kind: 'text',
        id,
        x: 0,
        y: 0,
        w: 80,
        h: 24,
        stroke: 'ink',
        strokeWidth: 1,
        seed: 2,
        text: value,
        size: 20
    };
}

function document(elements: DrawingElement[], rev = 3): DrawingDocument {
    return { version: 1, rev, elements };
}

function ids(): string[] {
    return drawing().elements.map((element) => element.id);
}

beforeEach(() => {
    drawing().setViewport({ w: 800, h: 600 });
    drawing().load('view-1', document([rect('a'), rect('b', 200)]), { camera: { center: { x: 390, y: 280 }, zoom: 1 }, focusedNodeId: null });
});

describe('bounds', () => {
    /* A line drawn to the left or upwards keeps its start in (x, y) and carries a negative size. */
    const line = (id: string, w: number, h: number): DrawingElement => ({
        kind: 'line',
        id,
        x: 300,
        y: 200,
        w,
        h,
        stroke: 'ink',
        strokeWidth: 2,
        seed: 3,
        points: [
            [0, 0],
            [w, h]
        ]
    });

    test('the camera fits an arrow drawn to the left where it is drawn, alone and beside another element', () => {
        drawing().replaceElements([rect('a'), line('l', -200, -100)]);

        drawing().select(['l']);
        drawing().zoomToSelection();
        // Its box runs from (100, 100) to (300, 200).
        expect(drawing().camera).toEqual({ x: 100, y: 75, zoom: 1.5 });

        drawing().fitAll();
        expect(drawing().camera).toEqual({ x: 250, y: 200, zoom: 1 });
    });
});

describe('loading', () => {
    test('the stored camera wins and the history starts empty', () => {
        expect(drawing().camera).toEqual({ x: 10, y: 20, zoom: 1 });
        expect(drawing().past).toEqual([]);
        expect(drawing().rev).toBe(3);
        expect(drawing().dirty).toBe(false);
    });

    test('without a stored camera the elements are fitted into view', () => {
        drawing().load('view-1', document([rect('a', 4000, 4000)]), null);
        const { x, y, zoom } = drawing().camera;
        expect(zoom).toBeGreaterThan(0);
        expect(x + 4000 * zoom).toBeGreaterThanOrEqual(0);
        expect(y + 4000 * zoom).toBeGreaterThanOrEqual(0);
        expect(x + 4100 * zoom).toBeLessThanOrEqual(800);
        expect(y + 4060 * zoom).toBeLessThanOrEqual(600);
    });

    test('a drawing without a size waits with its stored camera, and fits once when it has none', () => {
        const stored = { center: { x: 50, y: 30 }, zoom: 2 };
        const waiting = createDrawingStore();
        waiting.getState().load('view-1', document([rect('a')]), { camera: stored, focusedNodeId: null });
        expect(waiting.getState().viewCamera()).toBe(stored);
        waiting.getState().setViewport({ w: 400, h: 300 });
        expect(waiting.getState().pendingCamera).toBeNull();
        expect(waiting.getState().camera).toEqual({ x: 100, y: 90, zoom: 2 });

        const fitting = createDrawingStore();
        fitting.getState().load('view-1', document([rect('a', 4000, 4000)]), null);
        expect(fitting.getState().pendingCamera).toEqual({ kind: 'fit' });
        fitting.getState().setViewport({ w: 800, h: 600 });
        fitting.getState().panBy(10, 10);
        const moved = fitting.getState().camera;
        fitting.getState().setViewport({ w: 700, h: 500 });
        expect(fitting.getState().camera).toEqual(moved);
    });
});

describe('history', () => {
    test('a drag is one entry: the first step remembers, the rest do not', () => {
        drawing().select(['a']);
        drawing().moveSelected(10, 0, true);
        drawing().moveSelected(10, 0, false);
        drawing().moveSelected(10, 0, false);
        expect(drawing().past).toHaveLength(1);
        drawing().undo();
        expect(drawing().elements[0]).toMatchObject({ id: 'a', x: 0 });
    });

    test('undo and redo restore the elements, clear the selection and leave the camera alone', () => {
        const camera = drawing().camera;
        drawing().select(['a']);
        drawing().replaceElements([rect('b', 200)]);
        expect(ids()).toEqual(['b']);
        drawing().undo();
        expect(ids()).toEqual(['a', 'b']);
        expect(drawing().selection).toEqual([]);
        expect(drawing().camera).toEqual(camera);
        drawing().redo();
        expect(ids()).toEqual(['b']);
    });

    test('an edit after an undo clears what could be redone', () => {
        drawing().replaceElements([rect('b', 200)]);
        drawing().undo();
        expect(drawing().future).toHaveLength(1);
        drawing().addElement(rect('c', 400));
        expect(drawing().future).toEqual([]);
    });
});

describe('drawing and erasing', () => {
    test('a draft is nothing until it is committed', () => {
        drawing().beginDraft(rect('draft', 10, 10));
        expect(drawing().edits).toBe(0);
        drawing().updateDraft({ w: 300 });
        expect(drawing().commitDraft()).toBe('draft');
        expect(ids()).toEqual(['a', 'b', 'draft']);
        expect(drawing().selection).toEqual(['draft']);
        expect(drawing().elements.at(-1)).toMatchObject({ w: 300 });
    });

    test('a cancelled draft leaves no trace', () => {
        drawing().beginDraft(rect('draft'));
        drawing().cancelDraft();
        expect(ids()).toEqual(['a', 'b']);
        expect(drawing().edits).toBe(0);
    });

    test('an eraser drag is one undo step', () => {
        drawing().beginErase();
        drawing().eraseElement('a');
        drawing().eraseElement('a');
        drawing().eraseElement('b');
        expect(ids()).toEqual(['a', 'b']);
        drawing().commitErase();
        expect(ids()).toEqual([]);
        drawing().undo();
        expect(ids()).toEqual(['a', 'b']);
    });
});

describe('the selection', () => {
    test('select all and box selection exclude a locked element', () => {
        drawing().replaceElements([{ ...rect('a'), locked: true }, rect('b', 200)]);
        drawing().selectAll();
        expect(drawing().selection).toEqual(['b']);
        drawing().selectInRect({ x: -10, y: -10, w: 400, h: 100 });
        expect(drawing().selection).toEqual(['b']);
    });

    test('box selection takes an arrow drawn leftward and upward, and a turned shape where it is drawn', () => {
        const arrow: DrawingElement = {
            kind: 'line',
            id: 'arrow',
            x: 300,
            y: 400,
            w: -100,
            h: -100,
            stroke: 'ink',
            strokeWidth: 2,
            seed: 3,
            points: [
                [0, 0],
                [-100, -100]
            ]
        };
        // A quarter turn stands this 200 by 20 bar upright, from (90, -90) to (110, 110).
        drawing().replaceElements([{ ...rect('bar'), w: 200, h: 20, angle: Math.PI / 2 }, arrow]);

        drawing().selectInRect({ x: 190, y: 290, w: 60, h: 60 });
        expect(drawing().selection).toEqual(['arrow']);

        drawing().selectInRect({ x: 95, y: -80, w: 10, h: 10 });
        expect(drawing().selection).toEqual(['bar']);

        drawing().selectInRect({ x: 0, y: 0, w: 20, h: 20 });
        expect(drawing().selection).toEqual([]);
    });
});

describe('text', () => {
    test('an empty text takes itself off the drawing', () => {
        drawing().addElement(text('t1'));
        drawing().updateText('t1', '');
        expect(ids()).toEqual(['a', 'b']);
    });

    test('a text left as empty as it was placed goes too, and leaves no step to undo', () => {
        drawing().addElement(text('t1', ''));
        drawing().updateText('t1', '');
        expect(ids()).toEqual(['a', 'b']);
        expect(drawing().past).toEqual([]);
    });

    test('placing a text and writing it is one step, and writing it again is another', () => {
        drawing().addElement(text('t1', ''));
        drawing().updateText('t1', 'hello');
        drawing().updateText('t1', 'goodbye');
        drawing().undo();
        expect(drawing().elements.at(-1)).toMatchObject({ id: 't1', text: 'hello' });
        drawing().undo();
        expect(ids()).toEqual(['a', 'b']);
    });

    test('a style writes only the chosen field, so a text keeps its size unless the size itself is chosen', () => {
        expect(withStyle(text('t1'), { stroke: 'blue' })).toMatchObject({ size: 20, stroke: 'blue' });
        expect(withStyle(text('t1'), { textSize: 36 })).toMatchObject({ size: 36 });
        expect(withStyle(rect('a'), { strokeWidth: 4 })).toMatchObject({ stroke: 'ink', strokeWidth: 4 });
    });
});

describe('the tool', () => {
    test('a shape falls back to select, freehand stays, and Q keeps whatever is up', () => {
        drawing().setTool('rect');
        drawing().settleTool();
        expect(drawing().tool).toBe('select');
        drawing().setTool('freehand');
        drawing().settleTool();
        expect(drawing().tool).toBe('freehand');
        drawing().toggleToolLock();
        drawing().setTool('ellipse');
        drawing().settleTool();
        expect(drawing().tool).toBe('ellipse');
    });
});

describe('a document that comes in from disk', () => {
    test('it replaces the elements, keeps the camera and what survives of the selection', () => {
        const camera = drawing().camera;
        drawing().select(['a', 'b']);
        drawing().applyDocument(document([rect('b', 500)], 9));
        expect(ids()).toEqual(['b']);
        expect(drawing().selection).toEqual(['b']);
        expect(drawing().camera).toEqual(camera);
        expect(drawing().rev).toBe(9);
        expect(drawing().dirty).toBe(false);
    });

    test('the first elements of an empty drawing are fitted, and never those a person drew beside', () => {
        const store = createDrawingStore();
        store.getState().setViewport({ w: 800, h: 600 });
        store.getState().load('view-1', document([]), null);
        store.getState().applyDocument(document([rect('far', 5000, 5000)], 4));
        expect(store.getState().camera).toEqual({ x: -4650, y: -4730, zoom: 1 });

        const drawn = createDrawingStore();
        drawn.getState().setViewport({ w: 800, h: 600 });
        drawn.getState().load('view-1', document([]), null);
        drawn.getState().addElement(rect('mine'));
        drawn.getState().applyDocument(document([rect('mine'), rect('far', 5000, 5000)], 4));
        expect(drawn.getState().camera).toEqual({ x: 0, y: 0, zoom: 1 });
        expect(drawn.getState().viewCamera()).toEqual({ center: { x: 400, y: 300 }, zoom: 1 });
    });

    test('it is one step that undo takes back, saved like an edit, and the steps before it stay', () => {
        drawing().addElement(rect('c', 400));
        const edits = drawing().edits;
        drawing().applyDocument(document([rect('a'), rect('b', 200), rect('c', 400), rect('sun', 600)], 9));
        expect(drawing().edits).toBe(edits);
        drawing().undo();
        expect(ids()).toEqual(['a', 'b', 'c']);
        // The counter is what the client saves on, against the rev the change came with.
        expect(drawing().edits).toBe(edits + 1);
        expect(drawing().rev).toBe(9);
        drawing().undo();
        expect(ids()).toEqual(['a', 'b']);
    });

    test('the same elements again add no step', () => {
        const past = drawing().past.length;
        drawing().applyDocument(document([rect('a'), rect('b', 200)], 4));
        expect(drawing().past.length).toBe(past);
    });
});
