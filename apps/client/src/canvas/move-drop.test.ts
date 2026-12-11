import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ProjectCanvasView, ProjectDocument, ProjectNode, ProjectView } from '@ruimte/contracts';
import { GRID } from '@/canvas-model/math';
import { defaultCanvases } from '@/state/canvas';
import { useDocument } from '@/state/document';
import { provideViewHomes } from '@/state/view-homes';
import { carriedFrame, landingPoint, selectionCanLeave, takesSelection } from './move-drop';

function node(id: string, x: number, y: number, extra: Partial<ProjectNode> = {}): ProjectNode {
    return { id, kind: 'note', title: id, x, y, w: 200, h: 100, body: '', ...extra } as ProjectNode;
}

function canvas(id: string, nodes: ProjectNode[] = [], extra: Partial<ProjectCanvasView> = {}): ProjectCanvasView {
    return { kind: 'canvas', id, name: id, nodes, texts: [], edges: [], layouts: [], ...extra };
}

const GROUP = node('group', 400, 400, { kind: 'group', w: 600, h: 400 } as Partial<ProjectNode>);
const MAIN = canvas('main', [node('a', 0, 0), GROUP, node('inside', 480, 480), node('far', 2000, 2000)]);
const DRAWING = { kind: 'drawing', id: 'sketch', name: 'Sketch' } as ProjectView;

function load(views: ProjectView[]): void {
    const document: ProjectDocument = { version: 3, rev: 1, name: 'p', color: '#000', views };
    useDocument.getState().load(document, { activeViewId: 'main', views: {} });
}

beforeEach(() => {
    load([MAIN, canvas('other'), canvas('hidden', [], { hidden: true }), DRAWING]);
});

afterEach(() => {
    provideViewHomes(null);
});

describe('what takes a selection dragged off a canvas', () => {
    test('another canvas of the project does', () => {
        expect(takesSelection('main', 'other')).toBe(true);
    });

    test('its own canvas, a hidden canvas, a view that is no canvas and an unknown view do not', () => {
        for (const viewId of ['main', 'hidden', 'sketch', 'gone']) {
            expect(takesSelection('main', viewId)).toBe(false);
        }
    });

    test('a canvas that stands in another window does not', () => {
        provideViewHomes({ elsewhere: (viewId) => viewId === 'other', reach: () => undefined });
        expect(takesSelection('main', 'other')).toBe(false);
    });
});

describe('whether a selection dragged off a canvas has anywhere to go', () => {
    test('it does while another canvas could take it', () => {
        expect(selectionCanLeave('main')).toBe(true);
    });

    test('it does not from the only canvas a person could drop on, or from no canvas at all', () => {
        load([MAIN, canvas('hidden', [], { hidden: true }), DRAWING]);
        expect(selectionCanLeave('main')).toBe(false);
        expect(selectionCanLeave(null)).toBe(false);
    });

    test('it does not while every other canvas stands in another window', () => {
        provideViewHomes({ elsewhere: (viewId) => viewId === 'other', reach: () => undefined });
        expect(selectionCanLeave('main')).toBe(false);
    });
});

describe('where a dragged selection lands', () => {
    test('the frame of what moves holds what a picked group carries', () => {
        const main = defaultCanvases.peek('main')!.getState();
        expect(carriedFrame(main, ['a'])).toEqual({ x: 0, y: 0, w: 200, h: 100 });
        expect(carriedFrame(main, ['a', 'group'])).toEqual({ x: 0, y: 0, w: 1000, h: 800 });
        expect(carriedFrame(main, [])).toBeNull();
    });

    test('the grabbed point stands under the pointer, with the corner on the grid', () => {
        expect(landingPoint({ x: 10 * GRID, y: 20 * GRID }, { x: 4 * GRID, y: 2 * GRID })).toEqual({ x: 6 * GRID, y: 18 * GRID });
        expect(landingPoint({ x: 10 * GRID + 1, y: 20 * GRID - 1 }, { x: 0, y: 0 })).toEqual({ x: 10 * GRID, y: 20 * GRID });
    });
});
