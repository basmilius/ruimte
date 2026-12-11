import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ProjectCanvasView, ProjectEdge, ProjectNode, RequestMap } from '@ruimte/contracts';
import { act } from 'react';
import { LINE_GRID } from '@/canvas-model/line-geometry';
import { snapPoint, snapToGrid, toWorld } from '@/canvas-model/math';
import { landingPoint } from '@/canvas/move-drop';
import { moveToDialog } from '@/canvas/move-to';
import { showView } from '@/project/views';
import { defaultCanvases } from '@/state/canvas';
import { useDocument } from '@/state/document';
import { useToasts } from '@/state/toasts';
import { cancelNodeDrag, lookUpElementsWith, NODE_DROP_ATTRIBUTE, nodeDragging } from '@/surface/node-drag';
import { openCanvasPage, type CanvasPage } from '../../testing/canvas-page';
import { clickOn, pressKey, until } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';

function note(id: string, x: number): ProjectNode {
    return { id, kind: 'note', title: `Note ${id}`, x, y: 0, w: 240, h: 160, body: id } as ProjectNode;
}

/* Where the dragged note stands, on the grid, and in front so a press on it changes nothing. */
const B_X = 320;

const LINE: ProjectEdge = { id: 'edge-1', from: 'a', to: 'b' };

const MAIN: ProjectCanvasView = { kind: 'canvas', id: 'main', name: 'Main', nodes: [note('a', 0), note('b', B_X)], texts: [], edges: [], layouts: [] };
const OTHER: ProjectCanvasView = { kind: 'canvas', id: 'other', name: 'Other', nodes: [note('o', 0)], texts: [], edges: [], layouts: [] };

let machine: FakeMachine;
let canvas: CanvasPage;

/* Both canvases as tabs of one cell, `main` in front, so the page has a real tab of the other canvas. */
async function open(main: ProjectCanvasView = MAIN): Promise<void> {
    canvas = await openCanvasPage(machine, [main, OTHER], 'a');
    await act(async () => {
        useDocument.getState().dropViewAsTab('other', { column: 0, cell: 0 }, null);
        useDocument.getState().activateTab('main');
    });
    await until(() => tabOf('other') !== null && header('a') !== null);
}

/* Both canvases beside each other, each in a cell of its own. */
async function openBeside(): Promise<void> {
    canvas = await openCanvasPage(machine, [MAIN, OTHER], 'a');
    await act(async () => useDocument.getState().dropViewAt('other', { column: 0, cell: 0 }, 'right'));
    await until(() => cellOf('other')?.querySelector('[data-canvas-surface]') != null && header('b') !== null);
}

function tabOf(viewId: string): HTMLElement | null {
    return canvas.page.host.querySelector(`[data-tab-id="${viewId}"]`);
}

function header(nodeId: string): HTMLElement | null {
    return canvas.page.host.querySelector(`[data-split-cell][data-view-id="main"] [data-node-id="${nodeId}"] [data-node-header]`);
}

function chip(): HTMLElement | null {
    return document.querySelector('[data-node-drag-chip]');
}

/* The button is down until the release, as a real pointer says it on every move. */
function pointer(type: string, x: number, y: number, buttons = type === 'pointerup' ? 0 : 1): PointerEvent {
    return new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons, pointerId: 1, clientX: x, clientY: y });
}

function rowOf(viewId: string): HTMLElement | null {
    return canvas.page.host.querySelector(`[data-sidebar-row][data-view-id="${viewId}"]`);
}

function cellOf(viewId: string): HTMLElement | null {
    return canvas.page.host.querySelector(`[data-split-cell][data-view-id="${viewId}"]`);
}

const PRESS = { x: 100, y: 60 };

/*
 * A person presses the header of a node, moves it and takes the pointer off the canvas. The page has no
 * layout, so its canvas has no size and the pointer is off it as soon as it moves on.
 */
async function dragOff(nodeId: string): Promise<void> {
    const surface = cellOf('main')!.querySelector('[data-canvas-surface]')!;
    await act(async () => {
        header(nodeId)!.dispatchEvent(pointer('pointerdown', PRESS.x, PRESS.y));
        surface.dispatchEvent(pointer('pointermove', PRESS.x + 60, PRESS.y + 40));
        surface.dispatchEvent(pointer('pointermove', PRESS.x + 200, PRESS.y + 40));
    });
}

/* The pointer moves over `element` and lets go there. */
async function releaseOver(element: Element | null, at = { x: 300, y: 8 }): Promise<void> {
    lookUpElementsWith(() => element);
    await act(async () => {
        window.dispatchEvent(pointer('pointermove', at.x, at.y));
        window.dispatchEvent(pointer('pointerup', at.x, at.y));
    });
}

/* A canvas without a size holds one point: its own corner. */
const CORNER = { x: 0, y: 0 };

type Save = RequestMap['project.save']['payload'];

function idsOn(save: Save | undefined, viewId: string): string[] {
    const view = save?.content.views.find((candidate) => candidate.id === viewId);
    return view?.kind === 'canvas' ? (view.nodes ?? []).map((node) => node.id) : [];
}

function savedNode(viewId: string, nodeId: string): ProjectNode | undefined {
    const view = machine
        .requests('project.save')
        .at(-1)
        ?.content.views.find((candidate) => candidate.id === viewId);
    return view?.kind === 'canvas' ? (view.nodes ?? []).find((node) => node.id === nodeId) : undefined;
}

function savedIdsOn(viewId: string): string[] {
    return idsOn(machine.requests('project.save').at(-1), viewId);
}

/*
 * The saves that hold `nodeId` on the canvas `other`. The move that began on the canvas and was put back
 * is an edit of its own, saved before the move as the same canvas, so the count of all saves says less.
 */
function movesOf(nodeId: string): Save[] {
    return machine.requests('project.save').filter((save) => idsOn(save, 'other').includes(nodeId));
}

function toast(title: string) {
    return useToasts.getState().toasts.find((each) => each.title === title);
}

function button(text: string): HTMLElement | null {
    return ([...document.querySelectorAll('button')] as HTMLElement[]).find((each) => each.textContent?.trim() === text) ?? null;
}

function dialog(): HTMLElement | null {
    return document.querySelector('[role="dialog"]');
}

beforeEach(() => {
    machine = new FakeMachine();
});

afterEach(async () => {
    cancelNodeDrag();
    lookUpElementsWith(null);
    await canvas.close();
    moveToDialog.close();
    useToasts.setState({ toasts: [] });
});

describe('a node dragged off its canvas', () => {
    test('is carried as a chip, and stands on its canvas where it stood', async () => {
        await open();
        lookUpElementsWith(() => null);
        await dragOff('b');

        expect(nodeDragging()).toBe(true);
        expect(chip()?.textContent).toBe('Note b');
        expect(chip()?.hasAttribute('data-refused')).toBe(true);
        expect(document.body.hasAttribute('data-dragging')).toBe(true);
        const main = defaultCanvases.peek('main')!.getState();
        expect(main.nodes.b).toMatchObject({ x: B_X, y: 0 });
        // The move that began is no step of the history.
        expect(main.past).toHaveLength(0);
    });

    test('onto the tab of another canvas is one save with the node on that canvas', async () => {
        await open();
        lookUpElementsWith(() => tabOf('other'));
        await dragOff('b');
        expect(tabOf('other')!.hasAttribute(NODE_DROP_ATTRIBUTE)).toBe(true);
        expect(chip()?.hasAttribute('data-refused')).toBe(false);

        await releaseOver(tabOf('other'));
        await until(() => toast('Moved 1 item to "Other"') !== undefined);

        expect(movesOf('b')).toHaveLength(1);
        expect(savedIdsOn('other')).toEqual(['o', 'b']);
        expect(savedIdsOn('main')).toEqual(['a']);
        expect(chip()).toBeNull();
        expect(nodeDragging()).toBe(false);
        expect(tabOf('other')!.hasAttribute(NODE_DROP_ATTRIBUTE)).toBe(false);
        expect(document.body.hasAttribute('data-dragging')).toBe(false);
    });

    test('with a line to a node that stays asks first, and moves only once a person agrees', async () => {
        await open({ ...MAIN, edges: [LINE] });
        await dragOff('b');
        await releaseOver(tabOf('other'));

        await until(() => dialog() !== null);
        expect(dialog()!.textContent).toContain('Move to "Other"?');
        expect(movesOf('b')).toHaveLength(0);
        expect(defaultCanvases.peek('main')!.getState().nodes.b).toBeDefined();

        await clickOn(button('Move'));
        await until(() => toast('Moved 1 item to "Other"') !== undefined);
        expect(movesOf('b')).toHaveLength(1);
        expect(savedIdsOn('other')).toEqual(['o', 'b']);
    });

    test('let go over its own tab, or over nothing, moves nothing', async () => {
        await open();
        await dragOff('b');
        await releaseOver(tabOf('main'));
        expect(nodeDragging()).toBe(false);

        await dragOff('b');
        await releaseOver(null);
        expect(chip()).toBeNull();
        expect(movesOf('b')).toHaveLength(0);
        expect(Object.keys(defaultCanvases.peek('main')!.getState().nodes)).toEqual(['a', 'b']);
    });

    test('ends on Escape with nothing moved', async () => {
        await open();
        lookUpElementsWith(() => tabOf('other'));
        await dragOff('b');
        await pressKey(document.body, 'Escape');

        expect(nodeDragging()).toBe(false);
        expect(chip()).toBeNull();
        expect(tabOf('other')!.hasAttribute(NODE_DROP_ATTRIBUTE)).toBe(false);
        // A release after it is nobody's.
        await act(async () => {
            window.dispatchEvent(pointer('pointerup', 300, 8));
        });
        expect(movesOf('b')).toHaveLength(0);
        expect(useToasts.getState().toasts).toHaveLength(0);
    });

    test('let go outside the window carries nothing once the pointer is back', async () => {
        await openBeside();
        await dragOff('b');
        // No release was heard out there; the pointer comes back over its own canvas with no button down.
        lookUpElementsWith(() => cellOf('main'));
        await act(async () => {
            window.dispatchEvent(pointer('pointermove', CORNER.x, CORNER.y, 0));
        });

        expect(nodeDragging()).toBe(false);
        expect(chip()).toBeNull();
        expect(defaultCanvases.peek('main')!.getState().nodes.b).toMatchObject({ x: B_X, y: 0 });
        expect(defaultCanvases.peek('main')!.getState().past).toHaveLength(0);
        expect(movesOf('b')).toHaveLength(0);
    });

    test('goes on while the keyboard leaves what had it, and ends once the window loses it', async () => {
        await open();
        lookUpElementsWith(() => tabOf('other'));
        await dragOff('b');
        await act(async () => {
            header('a')!.dispatchEvent(new FocusEvent('blur'));
        });
        expect(nodeDragging()).toBe(true);

        await act(async () => {
            window.dispatchEvent(new FocusEvent('blur'));
        });
        expect(nodeDragging()).toBe(false);
        expect(movesOf('b')).toHaveLength(0);
    });

    test('onto a canvas that took the place of its own while it was carried lands there', async () => {
        canvas = await openCanvasPage(machine, [MAIN, OTHER], 'a');
        await until(() => rowOf('other') !== null && header('b') !== null);
        lookUpElementsWith(() => rowOf('other'));
        await dragOff('b');
        expect(rowOf('other')!.hasAttribute(NODE_DROP_ATTRIBUTE)).toBe(true);

        // What holding the pointer over the row does: the canvas opens in the one cell, and the keyboard leaves the canvas that went.
        const had = header('a')!;
        await act(async () => {
            showView('other');
            had.dispatchEvent(new FocusEvent('blur'));
        });
        await until(() => cellOf('other')?.querySelector('[data-canvas-surface]') != null);
        expect(nodeDragging()).toBe(true);

        await releaseOver(cellOf('other'), CORNER);
        await until(() => toast('Moved 1 item to "Other"') !== undefined);

        expect(movesOf('b')).toHaveLength(1);
        expect(savedIdsOn('main')).toEqual(['a']);
    });

    test('onto the sidebar row of another canvas goes beside what that canvas has', async () => {
        canvas = await openCanvasPage(machine, [MAIN, OTHER], 'a');
        await until(() => rowOf('other') !== null && header('b') !== null);
        lookUpElementsWith(() => rowOf('other'));
        await dragOff('b');

        await releaseOver(rowOf('other'));
        await until(() => toast('Moved 1 item to "Other"') !== undefined);

        expect(savedIdsOn('other')).toEqual(['o', 'b']);
        expect(savedNode('other', 'b')!.x).toBeGreaterThan(OTHER.nodes[0]!.x + OTHER.nodes[0]!.w);
    });
});

describe('a node dragged into a cell', () => {
    test('of another canvas lands with the point it was grabbed at under the pointer', async () => {
        await openBeside();
        const grabbed = toWorld(defaultCanvases.peek('main')!.getState().camera, PRESS);
        const under = toWorld(defaultCanvases.peek('other')!.getState().camera, CORNER);
        await dragOff('b');
        await releaseOver(cellOf('other'), CORNER);
        await until(() => toast('Moved 1 item to "Other"') !== undefined);

        // The frame of what moves is the note alone, so the grab is measured from the note's corner.
        const landed = landingPoint(under, { x: grabbed.x - B_X, y: grabbed.y });
        expect(movesOf('b')).toHaveLength(1);
        expect(savedNode('other', 'b')).toMatchObject(landed);
    });

    test('of its own canvas goes on as the move it was, with one step of history', async () => {
        await openBeside();
        const main = defaultCanvases.peek('main')!;
        const grabbed = toWorld(main.getState().camera, PRESS);
        const under = toWorld(main.getState().camera, CORNER);
        const surface = cellOf('main')!.querySelector('[data-canvas-surface]')!;
        await dragOff('b');
        expect(nodeDragging()).toBe(true);

        // Back over its canvas the chip goes and the node follows the pointer again, before any release.
        lookUpElementsWith(() => cellOf('main'));
        await act(async () => {
            surface.dispatchEvent(pointer('pointermove', CORNER.x, CORNER.y));
        });
        expect(nodeDragging()).toBe(false);
        expect(chip()).toBeNull();
        expect(main.getState().nodes.b).toMatchObject({ x: B_X + snapToGrid(under.x - grabbed.x), y: snapToGrid(under.y - grabbed.y) });

        await act(async () => {
            surface.dispatchEvent(pointer('pointerup', CORNER.x, CORNER.y));
        });
        expect(main.getState().past).toHaveLength(1);
        expect(movesOf('b')).toHaveLength(0);
    });
});

describe('a drawn line dragged off its canvas', () => {
    const LINED: ProjectCanvasView = {
        ...MAIN,
        lines: [{ id: 'l1', x: 0, y: 400, endX: 200, endY: 400, stroke: 'ink', strokeWidth: 2, strokeStyle: 'solid' }]
    };

    function drawn(): Element {
        return cellOf('main')!.querySelector('[data-canvas-line="l1"]')!;
    }

    /* A person presses the line, moves it and takes the pointer off the canvas, which has no size on this page. */
    async function dragLineOff(): Promise<void> {
        await act(async () => {
            drawn().dispatchEvent(pointer('pointerdown', PRESS.x, PRESS.y));
            drawn().dispatchEvent(pointer('pointermove', PRESS.x + 60, PRESS.y + 40));
            drawn().dispatchEvent(pointer('pointermove', PRESS.x + 200, PRESS.y + 40));
        });
    }

    test('is carried like a node, and lands on the canvas whose tab it is dropped on', async () => {
        await open(LINED);
        await until(() => cellOf('main')?.querySelector('[data-canvas-line="l1"]') != null);
        lookUpElementsWith(() => tabOf('other'));
        await dragLineOff();

        expect(nodeDragging()).toBe(true);
        expect(defaultCanvases.peek('main')!.getState().lines.l1).toMatchObject({ x: 0, y: 400, endX: 200, endY: 400 });
        expect(defaultCanvases.peek('main')!.getState().past).toHaveLength(0);

        await releaseOver(tabOf('other'));
        await until(() => toast('Moved 1 item to "Other"') !== undefined);

        const saved = machine.requests('project.save').at(-1)!.content.views;
        const linesOn = (viewId: string): string[] => ((saved.find((view) => view.id === viewId) as ProjectCanvasView).lines ?? []).map((line) => line.id);
        expect(linesOn('other')).toEqual(['l1']);
        expect(linesOn('main')).toEqual([]);
    });

    test('back over its own canvas stands under the pointer at once, as one step of history', async () => {
        canvas = await openCanvasPage(machine, [LINED, OTHER], 'a');
        await act(async () => useDocument.getState().dropViewAt('other', { column: 0, cell: 0 }, 'right'));
        await until(() => cellOf('other')?.querySelector('[data-canvas-surface]') != null && cellOf('main')?.querySelector('[data-canvas-line="l1"]') != null);
        const main = defaultCanvases.peek('main')!;
        const grabbed = toWorld(main.getState().camera, PRESS);
        const under = toWorld(main.getState().camera, CORNER);
        const offset = snapPoint({ x: under.x - grabbed.x, y: under.y - grabbed.y }, LINE_GRID);
        const line = drawn();
        await dragLineOff();
        expect(nodeDragging()).toBe(true);

        // The canvas hears nothing of this move itself: the line took the pointer back while the window heard it.
        lookUpElementsWith(() => cellOf('main'));
        await act(async () => {
            window.dispatchEvent(pointer('pointermove', CORNER.x, CORNER.y));
        });
        expect(nodeDragging()).toBe(false);
        expect(main.getState().lines.l1).toMatchObject({ x: offset.x, y: 400 + offset.y, endX: 200 + offset.x });

        await act(async () => {
            line.dispatchEvent(pointer('pointerup', CORNER.x, CORNER.y));
        });
        expect(main.getState().past).toHaveLength(1);
        expect(main.getState().lines.l1).toMatchObject({ x: offset.x, y: 400 + offset.y });
        expect(machine.requests('project.save').every((save) => idsOn(save, 'other').length === 1)).toBe(true);
    });
});

describe('a node dragged past the edge of the only canvas', () => {
    test('stays a move on that canvas, with no chip', async () => {
        canvas = await openCanvasPage(machine, [MAIN], 'a');
        await until(() => header('b') !== null);
        await dragOff('b');

        expect(nodeDragging()).toBe(false);
        expect(chip()).toBeNull();
        const main = defaultCanvases.peek('main')!.getState();
        expect(main.nodes.b!.x).toBeGreaterThan(B_X);
        expect(main.past).toHaveLength(1);
    });
});
