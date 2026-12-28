import { beforeEach, describe, expect, test } from 'bun:test';
import type { ProjectCanvasView, SplitLayout } from '@ruimte/contracts';
import { splitTree } from '@/layout/split';
import { canvasOf as view, projectDocument as document, terminalNode as node } from '../../testing/project-fixtures';
import { focusedCanvas, liveCanvases } from './canvas';
import { activeViewOf, useDocument } from './document';

function shape(): string[][] {
    return (useDocument.getState().layout?.columns ?? []).map((column) => column.cells.map((cell) => cell.viewId));
}

/* A splitter dragged in a grid of one axis, whose only branch is the root of the tree. */
function dragSplitter(sizes: number[]): void {
    const state = useDocument.getState();
    state.runSplitCommand({ type: 'resize', splitId: splitTree(state.layout!).root.id, sizes });
}

function tabsOf(): string[][] {
    return (useDocument.getState().layout?.columns ?? []).flatMap((column) => column.cells.map((cell) => cell.tabs ?? [cell.viewId]));
}

function openEditors(): string[] {
    return liveCanvases().map(([viewId]) => viewId);
}

beforeEach(() => {
    focusedCanvas().getState().setViewport({ w: 800, h: 600 });
    useDocument.getState().load(document([view('a', [node('n1')]), view('b', [node('n2')]), view('c'), view('d')]), {
        activeViewId: 'a',
        views: {}
    });
});

describe('a view another writer removed', () => {
    const beside: SplitLayout = {
        columns: [
            { size: 0.5, cells: [{ viewId: 'a', size: 1 }] },
            { size: 0.5, cells: [{ viewId: 'b', size: 1, tabs: ['b', '/p/notes.md', 'c'] }] }
        ],
        focus: { column: 1, cell: 0 }
    };
    const alone: SplitLayout = { columns: [{ size: 1, cells: [{ viewId: 'a', size: 1 }] }], focus: { column: 0, cell: 0 } };
    const all = [view('a', [node('n1')]), view('b', [node('n2')]), view('c'), view('d')];

    const open = (layout: SplitLayout): void => {
        useDocument.getState().load(document(all), { activeViewId: null, views: {}, layout }, { keys: ['/p/notes.md'], active: null });
    };

    const screen = () => {
        const { layout, emptyLayout, activeViewId, lastCanvasViewId, viewLocal } = useDocument.getState();
        return { layout, emptyLayout, activeViewId, lastCanvasViewId, stood: Object.keys(viewLocal).sort(), editors: openEditors().sort() };
    };

    test.each<{ what: string; layout: SplitLayout; gone: string[] }>([
        { what: 'a cell of its own', layout: beside, gone: ['a'] },
        { what: 'the front tab of the focused cell', layout: beside, gone: ['b'] },
        { what: 'a tab in the back', layout: beside, gone: ['c'] },
        { what: 'the only cell', layout: alone, gone: ['a'] },
        { what: 'the only cell, with every other view', layout: alone, gone: ['a', 'b', 'c', 'd'] }
    ])('leaves $what the way it does when the project is read again', ({ layout, gone }) => {
        const left = all.filter((entry) => !gone.includes(entry.id));
        open(layout);
        useDocument.getState().reload(document(left), useDocument.getState().exportLocal());
        const reread = screen();

        open(layout);
        useDocument.getState().applyMerge(left, {}, [], {});
        expect(screen()).toEqual(reread);
    });

    test('that stood in no cell leaves the grid, and the view that fills it, alone', () => {
        open(beside);
        useDocument.getState().toggleMaximized();
        const { layout, maximized } = useDocument.getState();

        useDocument.getState().applyMerge(
            all.filter((entry) => entry.id !== 'd'),
            {},
            [],
            {}
        );
        expect(useDocument.getState().layout).toBe(layout);
        expect(maximized).toBe('b');
        expect(useDocument.getState().maximized).toBe('b');
    });
});

describe('a project without a layout on disk', () => {
    test('opens as one cell on the view that was active', () => {
        expect(shape()).toEqual([['a']]);
        expect(useDocument.getState().activeViewId).toBe('a');
        expect(openEditors()).toEqual(['a']);
    });

    test('the layout it writes back is the one on screen', () => {
        useDocument.getState().splitFocused('right', 'b');
        expect(useDocument.getState().exportLocal().layout).toEqual({
            columns: [
                { size: 0.5, cells: [{ viewId: 'a', size: 1 }] },
                { size: 0.5, cells: [{ viewId: 'b', size: 1 }] }
            ],
            focus: { column: 1, cell: 0 }
        });
    });
});

describe('a layout on disk', () => {
    test('comes back with its cells, its focus and an editor per canvas', () => {
        const layout: SplitLayout = {
            columns: [
                { size: 0.5, cells: [{ viewId: 'a', size: 1 }] },
                { size: 0.5, cells: [{ viewId: 'b', size: 1 }] }
            ],
            focus: { column: 1, cell: 0 }
        };
        useDocument.getState().load(document([view('a', [node('n1')]), view('b', [node('n2')])]), { activeViewId: 'a', views: {}, layout });
        expect(shape()).toEqual([['a'], ['b']]);
        expect(useDocument.getState().activeViewId).toBe('b');
        expect(openEditors().sort()).toEqual(['a', 'b']);
    });

    test('a cell pointing at a view that is gone falls away with its column', () => {
        const layout: SplitLayout = {
            columns: [
                { size: 0.5, cells: [{ viewId: 'a', size: 1 }] },
                { size: 0.5, cells: [{ viewId: 'gone', size: 1 }] }
            ],
            focus: { column: 0, cell: 0 }
        };
        useDocument.getState().load(document([view('a')]), { activeViewId: 'a', views: {}, layout });
        expect(shape()).toEqual([['a']]);
    });
});

describe('splitting', () => {
    test('a split opens an editor of its own beside the one that was there, and the new cell takes the focus', () => {
        useDocument.getState().splitFocused('right', 'b');
        expect(shape()).toEqual([['a'], ['b']]);
        expect(useDocument.getState().activeViewId).toBe('b');
        const editors = new Map(liveCanvases());
        expect(editors.get('a')?.order).toEqual(['n1']);
        expect(editors.get('b')?.order).toEqual(['n2']);
    });

    test('an edit in a cell that is not focused still reaches the save', () => {
        useDocument.getState().splitFocused('right', 'b');
        useDocument.getState().focusCellAt({ column: 0, cell: 0 });
        focusedCanvas().getState().addText({ x: 0, y: 0 });
        useDocument.getState().focusCellAt({ column: 1, cell: 0 });
        const saved = useDocument
            .getState()
            .exportViews()
            .find((each) => each.id === 'a') as ProjectCanvasView;
        expect(saved.texts).toHaveLength(1);
    });

    test('the grid stops at three columns', () => {
        useDocument.getState().splitFocused('right', 'b');
        useDocument.getState().splitFocused('right', 'c');
        useDocument.getState().splitFocused('right', 'd');
        expect(shape()).toEqual([['a'], ['b'], ['c']]);
    });

    test('a view that is already up moves instead of appearing twice', () => {
        useDocument.getState().splitFocused('right', 'b');
        useDocument.getState().dropViewAt('a', { column: 1, cell: 0 }, 'down');
        expect(shape()).toEqual([['b', 'a']]);
        expect(openEditors().sort()).toEqual(['a', 'b']);
    });
});

describe('the focus', () => {
    test('steps between cells by direction and stops at the edge of the grid', () => {
        useDocument.getState().splitFocused('right', 'b');
        useDocument.getState().focusTowards('left');
        expect(useDocument.getState().activeViewId).toBe('a');
        useDocument.getState().focusTowards('right');
        expect(useDocument.getState().activeViewId).toBe('b');
        const before = useDocument.getState().layout;
        useDocument.getState().focusTowards('right');
        expect(useDocument.getState().layout).toBe(before);
    });

    test('a view that is already in a cell is focused rather than moved', () => {
        useDocument.getState().splitFocused('right', 'b');
        useDocument.getState().setActiveView('a');
        expect(shape()).toEqual([['a'], ['b']]);
        expect(useDocument.getState().activeViewId).toBe('a');
    });

    test('a view that is nowhere takes the place of the one in the focused cell', () => {
        useDocument.getState().splitFocused('right', 'b');
        useDocument.getState().setActiveView('c');
        expect(shape()).toEqual([['a'], ['c']]);
        expect(openEditors().sort()).toEqual(['a', 'c']);
    });
});

describe('closing a cell', () => {
    test('the neighbor grows and its editor goes', () => {
        useDocument.getState().splitFocused('right', 'b');
        useDocument.getState().closeCellAt({ column: 1, cell: 0 });
        expect(shape()).toEqual([['a']]);
        expect(openEditors()).toEqual(['a']);
        expect(useDocument.getState().activeViewId).toBe('a');
        expect(useDocument.getState().layout).toEqual({
            columns: [{ size: 1, cells: [{ viewId: 'a', size: 1 }] }],
            focus: { column: 0, cell: 0 }
        });
    });

    test('the last cell closes without removing its view from the project', () => {
        useDocument.getState().closeCellAt({ column: 0, cell: 0 });
        expect(useDocument.getState().layout).toBeNull();
        expect(useDocument.getState().activeViewId).toBeNull();
        expect(useDocument.getState().emptyLayout).toBe(true);
        expect(openEditors()).toEqual([]);
        expect(useDocument.getState().views.map((view) => view.id)).toEqual(['a', 'b', 'c', 'd']);
        useDocument.getState().setActiveView('a');
        expect(shape()).toEqual([['a']]);
        expect(useDocument.getState().emptyLayout).toBe(false);
    });

    test('what the closing cell held is written back first', () => {
        useDocument.getState().splitFocused('right', 'b');
        focusedCanvas().getState().addText({ x: 0, y: 0 });
        useDocument.getState().closeCellAt({ column: 1, cell: 0 });
        const saved = useDocument.getState().views.find((each) => each.id === 'b') as ProjectCanvasView;
        expect(saved.texts).toHaveLength(1);
    });
});

describe('loose views in cells', () => {
    const NOTES = '/p/notes.md';

    test('stand in the layout as the focused view but are no view of the project', () => {
        expect(useDocument.getState().dropLooseAt(NOTES, { column: 0, cell: 0 }, 'right')).toBe(true);
        const state = useDocument.getState();
        expect(shape()).toEqual([['a'], [NOTES]]);
        expect(state.activeViewId).toBe(NOTES);
        expect(activeViewOf(state)).toBeNull();
        expect(state.bodyFocused).toBe(true);
        expect(state.exportViews().map((view) => view.id)).toEqual(['a', 'b', 'c', 'd']);
        expect(state.exportLocal()).toMatchObject({ activeViewId: NOTES, layout: { columns: [{ cells: [{ viewId: 'a' }] }, { cells: [{ viewId: NOTES }] }] } });
        expect(state.edits).toBe(0);
    });

    test('leave the layout when their cell closes or is replaced', () => {
        useDocument.getState().dropLooseAt(NOTES, { column: 0, cell: 0 }, 'right');
        useDocument.getState().setActiveView('b');
        expect(shape()).toEqual([['a'], ['b']]);
        useDocument.getState().dropLooseAt('/p/other.md', { column: 1, cell: 0 }, 'down');
        useDocument.getState().closeCellAt({ column: 1, cell: 1 });
        expect(shape()).toEqual([['a'], ['b']]);
    });

    test('survive a reload of the same project and leave when another project loads', () => {
        useDocument.getState().dropLooseAt(NOTES, { column: 0, cell: 0 }, 'right');
        const changed = document([view('a'), view('b')]);
        useDocument.getState().reload(changed, useDocument.getState().exportLocal());
        expect(shape()).toEqual([['a'], [NOTES]]);
        expect(useDocument.getState().activeViewId).toBe(NOTES);
        useDocument.getState().load(changed, useDocument.getState().exportLocal());
        expect(shape()).toEqual([['a']]);
    });

    test('a full grid takes none and makes no edit', () => {
        useDocument.getState().splitFocused('right', 'b');
        useDocument.getState().splitFocused('right', 'c');
        expect(useDocument.getState().dropLooseAt(NOTES, { column: 0, cell: 0 }, 'right')).toBe(false);
        expect(shape()).toEqual([['a'], ['b'], ['c']]);
        expect(useDocument.getState().edits).toBe(0);
    });

    test('shown in a plain cell take the place of its view, and the way back puts the view back', () => {
        const shown = useDocument.getState().showLoose(NOTES)!;
        expect(shown.replaced).toBe('a');
        expect(useDocument.getState().layout!.columns[0]!.cells[0]).toEqual({ viewId: NOTES, size: 1 });
        useDocument.getState().undoShowView(shown);
        expect(shape()).toEqual([['a']]);
        expect(useDocument.getState().layout!.columns[0]!.cells[0]!.tabs).toBeUndefined();
    });

    test('shown over a loose view replace it', () => {
        useDocument.getState().dropLooseAt(NOTES, { column: 0, cell: 0 }, 'right');
        useDocument.getState().showLoose('/p/other.md');
        expect(tabsOf()).toEqual([['a'], ['/p/other.md']]);
    });

    test('shown over a loose view that is gone take the way back without it', () => {
        useDocument.getState().dropLooseAt(NOTES, { column: 0, cell: 0 }, 'right');
        const shown = useDocument.getState().showView('b')!;
        expect(shown.replaced).toBe(NOTES);
        useDocument.getState().undoShowView(shown);
        expect(shape()).toEqual([['a'], ['b']]);
    });

    test('a view deleted from a host takes its tab and leaves the other tabs standing', () => {
        useDocument.getState().dropLooseAt(NOTES, { column: 0, cell: 0 }, 'right');
        useDocument.getState().dropLooseAsTab('b', { column: 1, cell: 0 });
        expect(tabsOf()).toEqual([['a'], [NOTES, 'b']]);
        expect(useDocument.getState().trashView('b')).toBe(true);
        expect(tabsOf()).toEqual([['a'], [NOTES]]);
        expect(useDocument.getState().restoreView('b')).toBe(true);
        expect(tabsOf()).toEqual([['a'], [NOTES, 'b']]);
    });
});

describe('tab hosts in the document', () => {
    /* The first key takes the focused cell's place, the rest join it as tabs the way a drag would. */
    function hostOf(first: string, ...rest: string[]): void {
        useDocument.getState().showLoose(first);
        for (const key of rest) {
            useDocument.getState().dropLooseAsTab(key, useDocument.getState().layout!.focus);
        }
    }

    test('a view of the project shown in a focused host is a tab of it, and the way back takes it out', () => {
        hostOf('/p/a.md', '/p/b.md');
        const shown = useDocument.getState().showView('b')!;
        expect(tabsOf()).toEqual([['/p/a.md', '/p/b.md', 'b']]);
        expect(useDocument.getState().activeViewId).toBe('b');
        useDocument.getState().undoShowView(shown);
        expect(tabsOf()).toEqual([['/p/a.md', '/p/b.md']]);
    });

    test('a loose view shown in a plain cell takes its place, even with a host elsewhere', () => {
        hostOf('/p/a.md', '/p/b.md');
        useDocument.getState().splitFocused('right', 'b');
        useDocument.getState().showLoose('/p/c.md');
        expect(tabsOf()).toEqual([['/p/a.md', '/p/b.md'], ['/p/c.md']]);
    });

    test('steps along the tabs of the focused host, round the ends, and leaves a plain cell alone', () => {
        hostOf('/p/a.md', '/p/b.md', '/p/c.md');
        expect(useDocument.getState().activeViewId).toBe('/p/c.md');
        useDocument.getState().stepTab(1);
        expect(useDocument.getState().activeViewId).toBe('/p/a.md');
        useDocument.getState().stepTab(-1);
        expect(useDocument.getState().activeViewId).toBe('/p/c.md');
        useDocument.getState().splitFocused('right', 'b');
        useDocument.getState().stepTab(1);
        expect(useDocument.getState().activeViewId).toBe('b');
    });

    test('a host moves whole, tabs and all', () => {
        hostOf('/p/a.md', '/p/b.md');
        useDocument.getState().splitFocused('right', 'b');
        useDocument.getState().moveCellTo({ column: 0, cell: 0 }, { column: 1, cell: 0 }, 'center');
        expect(tabsOf()).toEqual([['b'], ['/p/a.md', '/p/b.md']]);
    });

    test('a view of the project closes as a tab without leaving the project, including the last tab', () => {
        hostOf('/p/a.md');
        useDocument.getState().showView('b', { newTab: true });
        useDocument.getState().closeViewTab('b');
        expect(tabsOf()).toEqual([['/p/a.md']]);
        expect(useDocument.getState().views.map((each) => each.id)).toContain('b');
        useDocument.getState().closeViewTab('/p/a.md');
        expect(useDocument.getState().layout).toBeNull();
    });

    test('a loose view left alone in a host stands as a plain view', () => {
        hostOf('/p/a.md');
        useDocument.getState().showView('b', { newTab: true });
        useDocument.getState().closeViewTab('b');
        expect(useDocument.getState().layout!.columns[0]!.cells[0]).toEqual({ viewId: '/p/a.md', size: 1 });
    });

    test.each(['file', 'database'] as const)('a project %s view left alone in a host stands as a plain view and can close', (kind) => {
        hostOf('/p/a.md', '/p/b.md');
        const id =
            kind === 'file'
                ? useDocument.getState().addFileView('notes', '/p/notes.md')
                : useDocument.getState().addDatabaseView('orders', { connectionId: 'shop', schema: 'shop', table: 'orders', mode: 'data' });
        useDocument.getState().closeViewTab('/p/a.md');
        useDocument.getState().closeViewTab('/p/b.md');
        expect(useDocument.getState().layout!.columns[0]!.cells[0]).toEqual({ viewId: id, size: 1 });
        useDocument.getState().closeViewTab(id);
        expect(useDocument.getState().layout).toBeNull();
        expect(useDocument.getState().views.some((view) => view.id === id)).toBe(true);
    });

    test('an empty layout survives saving, loading and reloading, and a view can open again', () => {
        useDocument.getState().closeCellAt({ column: 0, cell: 0 });
        const local = JSON.parse(JSON.stringify(useDocument.getState().exportLocal()));
        expect(local).toMatchObject({ activeViewId: null, emptyLayout: true });
        const saved = document(useDocument.getState().exportViews());
        useDocument.getState().load(saved, local);
        expect(useDocument.getState().layout).toBeNull();
        expect(useDocument.getState().emptyLayout).toBe(true);
        useDocument.getState().reload(saved, local);
        expect(useDocument.getState().layout).toBeNull();
        useDocument.getState().setActiveView('b');
        expect(shape()).toEqual([['b']]);
        expect(useDocument.getState().exportLocal().emptyLayout).toBeUndefined();
    });

    test('an untouched empty project is distinct from closing its last loose tab', () => {
        useDocument.getState().load(document([]), null);
        expect(useDocument.getState().emptyLayout).toBe(false);
        expect(useDocument.getState().exportLocal().emptyLayout).toBeUndefined();
        useDocument.getState().showLoose('/p/a.md');
        useDocument.getState().closeViewTab('/p/a.md');
        expect(useDocument.getState().emptyLayout).toBe(true);
        expect(useDocument.getState().exportLocal().emptyLayout).toBe(true);
    });

    test('loading an old one-tab host restores a plain view', () => {
        useDocument.getState().load(document([view('a')]), {
            activeViewId: 'a',
            views: {},
            layout: { columns: [{ size: 1, cells: [{ viewId: 'a', tabs: ['gone', 'a'], size: 1 }] }], focus: { column: 0, cell: 0 } }
        });
        expect(useDocument.getState().layout!.columns[0]!.cells[0]).toEqual({ viewId: 'a', size: 1 });
    });

    test('deleting a tab collapses its host and restoring it brings the original host back', () => {
        useDocument.getState().dropViewAsTab('b', { column: 0, cell: 0 }, null);
        const before = useDocument.getState().layout;
        expect(useDocument.getState().trashView('b')).toBe(true);
        expect(useDocument.getState().layout!.columns[0]!.cells[0].tabs).toBeUndefined();
        expect(useDocument.getState().restoreView('b')).toBe(true);
        expect(useDocument.getState().layout).toBe(before);
    });
});

describe('a local file with the files cell of an older release', () => {
    const FILES = {
        columns: [
            { size: 0.5, cells: [{ viewId: 'a', size: 1 }] },
            { size: 0.5, cells: [{ viewId: 'files', size: 1 }] }
        ],
        focus: { column: 1, cell: 0 }
    };

    function load(layout: SplitLayout | undefined, activeViewId: string, strip: { keys: string[]; active: string | null }): void {
        useDocument.getState().load(document([view('a'), view('b')]), { activeViewId, views: {}, ...(layout ? { layout } : {}) }, strip);
    }

    test('becomes a host whose tabs are the strip, in its order, with the tab that was up in front', () => {
        load(FILES, 'files', { keys: ['/p/a.ts', '/p/b.ts', 'database:x'], active: '/p/b.ts' });
        expect(useDocument.getState().layout!.columns[1]!.cells[0]).toEqual({ viewId: '/p/b.ts', tabs: ['/p/a.ts', '/p/b.ts', 'database:x'], size: 1 });
        expect(useDocument.getState().layout!.focus).toEqual({ column: 1, cell: 0 });
        expect(useDocument.getState().activeViewId).toBe('/p/b.ts');
    });

    test('with an empty strip leaves nothing of the cell', () => {
        load(FILES, 'files', { keys: [], active: null });
        expect(shape()).toEqual([['a']]);
    });

    test('with only an active view named reads as a grid of that one view', () => {
        load(undefined, 'files', { keys: ['/p/a.ts'], active: '/p/a.ts' });
        expect(shape()).toEqual([['/p/a.ts']]);
        expect(useDocument.getState().layout!.columns[0]!.cells[0]!.tabs).toBeUndefined();
    });

    test('without the cell leaves the strip unplaced in the layout', () => {
        load({ columns: [{ size: 1, cells: [{ viewId: 'a', size: 1 }] }], focus: { column: 0, cell: 0 } }, 'a', { keys: ['/p/a.ts'], active: '/p/a.ts' });
        expect(shape()).toEqual([['a']]);
    });

    test('is migrated once: what it writes back names the tabs and no files cell', () => {
        load(FILES, 'files', { keys: ['/p/a.ts'], active: '/p/a.ts' });
        const written = useDocument.getState().exportLocal();
        expect(JSON.stringify(written)).not.toContain('"files"');
        useDocument.getState().load(document([view('a'), view('b')]), written, { keys: ['/p/a.ts'], active: '/p/a.ts' });
        expect(useDocument.getState().layout!.columns[1]!.cells[0]).toEqual({ viewId: '/p/a.ts', size: 1 });
    });

    test('a cell that names a loose key the pool does not hold is dropped', () => {
        const layout: SplitLayout = {
            columns: [
                {
                    size: 1,
                    cells: [
                        { viewId: 'a', size: 1 },
                        { viewId: '/p/gone.ts', tabs: ['/p/gone.ts', '/p/here.ts'], size: 1 }
                    ]
                }
            ],
            focus: { column: 0, cell: 1 }
        };
        load(layout, 'a', { keys: ['/p/here.ts'], active: null });
        expect(tabsOf()).toEqual([['a'], ['/p/here.ts']]);
    });
});

describe('deleting a view that is in a cell', () => {
    test('takes its cell with it and leaves the rest of the grid standing', () => {
        useDocument.getState().splitFocused('right', 'b');
        useDocument.getState().splitFocused('right', 'c');
        useDocument.getState().deleteView('b');
        expect(shape()).toEqual([['a'], ['c']]);
        expect(openEditors().sort()).toEqual(['a', 'c']);
    });
});

describe('resizing', () => {
    test('a drag between two columns moves the share and nothing else', () => {
        useDocument.getState().splitFocused('right', 'b');
        dragSplitter([0.7, 0.3]);
        const [left, right] = useDocument.getState().layout!.columns;
        expect(left!.size).toBeCloseTo(0.7, 10);
        expect(right!.size).toBeCloseTo(0.3, 10);
        expect(shape()).toEqual([['a'], ['b']]);
    });

    test('a drag between two cells of one column moves those two', () => {
        useDocument.getState().splitFocused('down', 'b');
        dragSplitter([0.25, 0.75]);
        const [top, bottom] = useDocument.getState().layout!.columns[0]!.cells;
        expect(top!.size).toBeCloseTo(0.25, 10);
        expect(bottom!.size).toBeCloseTo(0.75, 10);
    });

    test('a press in a cell takes the focus through the same door, as a move of the grid', () => {
        useDocument.getState().splitFocused('right', 'b');
        useDocument.getState().toggleMaximized();
        const paneOfA = splitTree(useDocument.getState().layout!).root;
        const id = paneOfA.type === 'split' ? paneOfA.children[0]!.id : paneOfA.id;
        useDocument.getState().runSplitCommand({ type: 'focus', paneId: id });
        expect(useDocument.getState().activeViewId).toBe('a');
        expect(useDocument.getState().maximized).toBeNull();
    });
});

describe('maximizing a cell', () => {
    const maximized = (): string | null => useDocument.getState().maximized;

    test('fills the grid with the focused cell and gives the very same grid back, and one cell has nothing to fill', () => {
        useDocument.getState().toggleMaximized();
        expect(maximized()).toBeNull();
        useDocument.getState().splitFocused('right', 'b');
        dragSplitter([0.7, 0.3]);
        const before = useDocument.getState().layout;
        useDocument.getState().toggleMaximized();
        expect(maximized()).toBe('b');
        expect(useDocument.getState().layout).toBe(before);
        useDocument.getState().toggleMaximized();
        expect(maximized()).toBeNull();
        expect(useDocument.getState().layout).toBe(before);
    });

    test('any move of the grid ends it, and a splitter drag does not', () => {
        useDocument.getState().splitFocused('right', 'b');
        useDocument.getState().toggleMaximized();
        dragSplitter([0.6, 0.4]);
        expect(maximized()).toBe('b');
        useDocument.getState().splitFocused('down', 'c');
        expect(maximized()).toBeNull();
        useDocument.getState().toggleMaximized();
        useDocument.getState().focusCellAt({ column: 0, cell: 0 });
        expect(maximized()).toBeNull();
        useDocument.getState().toggleMaximized();
        useDocument.getState().closeCellAt({ column: 1, cell: 1 });
        expect(maximized()).toBeNull();
    });

    test('is never written down', () => {
        useDocument.getState().splitFocused('right', 'b');
        useDocument.getState().toggleMaximized();
        expect(JSON.stringify(useDocument.getState().exportLocal())).not.toContain('maximized');
    });
});

describe('closing more than one cell', () => {
    test('the others go with their editors, and the one kept fills the grid', () => {
        useDocument.getState().splitFocused('right', 'b');
        useDocument.getState().splitFocused('down', 'c');
        useDocument.getState().closeOtherCells({ column: 1, cell: 0 });
        expect(shape()).toEqual([['b']]);
        expect(openEditors()).toEqual(['b']);
        expect(useDocument.getState().activeViewId).toBe('b');
        expect(useDocument.getState().views.map((each) => each.id)).toEqual(['a', 'b', 'c', 'd']);
    });

    test('the columns to the right go and the focus comes along when it was there', () => {
        useDocument.getState().splitFocused('right', 'b');
        useDocument.getState().splitFocused('right', 'c');
        useDocument.getState().closeCellsRightOf({ column: 0, cell: 0 });
        expect(shape()).toEqual([['a']]);
        expect(useDocument.getState().activeViewId).toBe('a');
    });
});

describe('tabs dragged and commanded', () => {
    test('a view from the sidebar dropped on a plain bar makes the cell a host of both, the new one in front', () => {
        expect(useDocument.getState().dropViewAsTab('b', { column: 0, cell: 0 }, null)).toBe(true);
        expect(tabsOf()).toEqual([['a', 'b']]);
        expect(useDocument.getState().activeViewId).toBe('b');
        expect(openEditors().sort()).toEqual(['a', 'b']);
    });

    test('a tab dropped at a position of another strip leaves its own and lands there', () => {
        useDocument.getState().dropViewAsTab('b', { column: 0, cell: 0 }, null);
        useDocument.getState().splitFocused('right', 'c');
        useDocument.getState().dropViewAsTab('a', { column: 1, cell: 0 }, 0);
        expect(tabsOf()).toEqual([['b'], ['a', 'c']]);
        expect(useDocument.getState().layout!.columns[0]!.cells[0].tabs).toBeUndefined();
        expect(useDocument.getState().layout!.focus).toEqual({ column: 1, cell: 0 });
    });

    test('a tab dropped within its own strip reorders it', () => {
        useDocument.getState().dropViewAsTab('b', { column: 0, cell: 0 }, null);
        useDocument.getState().dropViewAsTab('c', { column: 0, cell: 0 }, null);
        expect(tabsOf()).toEqual([['a', 'b', 'c']]);
        useDocument.getState().dropViewAsTab('a', { column: 0, cell: 0 }, 3);
        expect(tabsOf()).toEqual([['b', 'c', 'a']]);
    });

    test('a view that fills a cell alone cannot become a tab of that cell, and a divider, which never opens, is no tab', () => {
        expect(useDocument.getState().dropViewAsTab('a', { column: 0, cell: 0 }, null)).toBe(false);
        const id = useDocument.getState().addSeparatorView();
        expect(useDocument.getState().dropViewAsTab(id, { column: 0, cell: 0 }, null)).toBe(false);
        expect(tabsOf()).toEqual([['a']]);
    });

    test('moving a tab steps along the strip and stops at the ends', () => {
        useDocument.getState().dropViewAsTab('b', { column: 0, cell: 0 }, null);
        useDocument.getState().dropViewAsTab('c', { column: 0, cell: 0 }, null);
        useDocument.getState().moveTab('c', -1);
        expect(tabsOf()).toEqual([['a', 'c', 'b']]);
        useDocument.getState().moveTab('a', -1);
        expect(tabsOf()).toEqual([['a', 'c', 'b']]);
    });

    test('a tab splits off to a cell of its own on the right, and a lone tab does not', () => {
        useDocument.getState().dropViewAsTab('b', { column: 0, cell: 0 }, null);
        expect(useDocument.getState().splitTabOff('b')).toBe(true);
        expect(tabsOf()).toEqual([['a'], ['b']]);
        expect(
            useDocument
                .getState()
                .layout!.columns.flatMap((column) => column.cells)
                .every((cell) => cell.tabs === undefined)
        ).toBe(true);
        expect(useDocument.getState().splitTabOff('b')).toBe(false);
    });

    test('a host with one tab left automatically ungroups and keeps the editor and its state', () => {
        focusedCanvas().getState().addText({ x: 20, y: 30 });
        const editor = focusedCanvas();
        useDocument.getState().dropViewAsTab('b', { column: 0, cell: 0 }, null);
        useDocument.getState().closeViewTab('b');
        expect(useDocument.getState().layout!.columns[0]!.cells[0]!.tabs).toBeUndefined();
        expect(focusedCanvas()).toBe(editor);
        expect((useDocument.getState().exportViews()[0] as ProjectCanvasView).texts).toHaveLength(1);
    });

    test('closing a background tab also ungroups the remaining active view', () => {
        useDocument.getState().dropViewAsTab('b', { column: 0, cell: 0 }, null);
        useDocument.getState().closeViewTab('a');
        expect(useDocument.getState().layout!.columns[0]!.cells[0]).toEqual({ viewId: 'b', size: 1 });
        expect(useDocument.getState().activeViewId).toBe('b');
    });

    test('showing a view as a new tab makes a host of the focused cell and can be undone', () => {
        const shown = useDocument.getState().showView('b', { newTab: true })!;
        expect(tabsOf()).toEqual([['a', 'b']]);
        useDocument.getState().undoShowView(shown);
        expect(tabsOf()).toEqual([['a']]);
    });
});
