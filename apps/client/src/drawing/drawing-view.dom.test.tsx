import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { isApplePlatform } from '@adecore/ui';
import type { DrawingDocument, DrawingElement, ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { renamingView } from '@/project/dialogs';
import { liveDrawing } from '@/state/drawing';
import { useSettings } from '@/state/settings';
import { holdSpace, releaseSpace } from '@/surface/canvas/space-pan';
import { clickOn, mount, pressKey, until, type Mounted } from '../../testing/dom';
import { menuItem } from '../../testing/dom-helpers';
import { contributeExportRow, openExportMenu } from '../../testing/export-menu';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const SKETCH: ProjectView = { kind: 'drawing', id: 'drawing-sketch', name: 'Sketch' };
const DRAWN: DrawingDocument = {
    version: 1,
    rev: 3,
    elements: [{ kind: 'rect', id: 'box', x: 0, y: 0, w: 100, h: 60, stroke: 'ink', strokeWidth: 2, seed: 1 }]
};
const EMPTY_HINT = 'Nothing drawn yet';
const OTHER: ProjectView = { kind: 'drawing', id: 'drawing-other', name: 'Other' };

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('drawing.open', () => ({ document: DRAWN }));
    machine.answer('drawing.save', ({ baseRev }) => ({ rev: baseRev + 1 }));
    workspace = await openFakeWorkspace(machine, { views: [SKETCH] }, { activeViewId: SKETCH.id, views: {} });
    page = mount();
    await page.renderApp();
});

afterEach(async () => {
    renamingView.set(null);
    await page.unmount();
    workspace.close();
});

describe('a drawing view', () => {
    test('opens the drawing it names and draws it without the hint for an empty one', async () => {
        await until(() => machine.requests('drawing.open').length > 0);
        expect(machine.requests('drawing.open')[0]).toEqual({ projectId: 'project-atlas', viewId: SKETCH.id });
        await until(() => page.host.querySelector('canvas') !== null);
        expect(page.host.textContent).not.toContain(EMPTY_HINT);
    });

    test('a drawing emptied with select all and Delete shows the hint and saves over the rev it read', async () => {
        await until(() => page.host.querySelector('canvas') !== null && machine.requests('drawing.open').length > 0);
        const apple = isApplePlatform();
        await pressKey(document.body, 'a', { metaKey: apple, ctrlKey: !apple });
        await pressKey(document.body, 'Delete');
        await until(() => page.host.textContent?.includes(EMPTY_HINT) === true);

        // Leaving the window writes what is pending at once, instead of after the save delay.
        await act(async () => {
            window.dispatchEvent(new Event('beforeunload'));
        });
        await until(() => machine.requests('drawing.save').length > 0);
        expect(machine.requests('drawing.save')[0]).toEqual({ projectId: 'project-atlas', viewId: SKETCH.id, baseRev: 3, content: { elements: [] } });
    });

    test('a rename that hangs in the sidebar leaves the tool keys to the drawing', async () => {
        await until(() => page.host.querySelector('canvas') !== null && liveDrawing(SKETCH.id) !== null);
        await act(async () => renamingView.set('heading-1'));
        await pressKey(document.body, 'r');

        expect(liveDrawing(SKETCH.id)?.tool).toBe('rect');
    });

    test('keeps the text size picked in the style menu for what is written next', async () => {
        await until(() => page.host.querySelector('canvas') !== null && liveDrawing(SKETCH.id) !== null);
        await clickOn(page.host.querySelector('button[aria-label="Style"]'));
        await until(() => menuItem('96 px', 'menuitemradio') !== null);
        await clickOn(menuItem('96 px', 'menuitemradio'));

        expect(liveDrawing(SKETCH.id)?.style.textSize).toBe(96);
    });

    test('a change the machine announces is drawn in place of what was there', async () => {
        await until(() => page.host.querySelector('canvas') !== null && machine.requests('drawing.open').length > 0);
        await act(async () => {
            machine.emit('drawing.changed', { projectId: 'project-atlas', viewId: SKETCH.id, document: { ...DRAWN, rev: 4, elements: [] } });
        });
        await until(() => page.host.textContent?.includes(EMPTY_HINT) === true);
        expect(machine.requests('drawing.save')).toEqual([]);
    });
});

describe('the pointer on a drawing', () => {
    const FILLED = { ...DRAWN.elements[0]!, fill: 'solid' } as DrawingElement;

    const surface = (): HTMLElement => page.host.querySelector<HTMLElement>('.canvas-ground.touch-none')!;

    const drag = async (from: [number, number], ...to: [number, number][]): Promise<void> => {
        const send = (type: string, [x, y]: [number, number]): void => {
            surface().dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: x, clientY: y }));
        };

        await act(async () => {
            send('pointerdown', from);
            to.forEach((point) => send('pointermove', point));
            send('pointerup', to.at(-1) ?? from);
        });
    };

    beforeEach(async () => {
        await until(() => liveDrawing(SKETCH.id)?.elements.length === 1);
        await act(async () => {
            liveDrawing(SKETCH.id)!.replaceElements([FILLED]);
            liveDrawing(SKETCH.id)!.setCamera({ x: 0, y: 0, zoom: 1 });
        });
    });

    afterEach(async () => {
        await act(async () => useSettings.getState().update({ drawingSnap: false }));
    });

    test('a text nobody wrote in is gone once Escape closes it', async () => {
        await act(async () => liveDrawing(SKETCH.id)!.setTool('text'));
        await drag([300, 300]);
        const editor = page.host.querySelector('textarea')!;
        expect(liveDrawing(SKETCH.id)!.elements).toHaveLength(2);

        await pressKey(editor, 'Escape');
        expect(liveDrawing(SKETCH.id)!.elements).toEqual([FILLED]);
    });

    test('with snapping on a moved shape stays on the grid, wherever in it the press landed', async () => {
        await act(async () => useSettings.getState().update({ drawingSnap: true }));
        await drag([11, 20], [12, 20]);
        expect(liveDrawing(SKETCH.id)!.elements).toEqual([FILLED]);

        await drag([11, 20], [12, 20], [60, 77]);
        expect(liveDrawing(SKETCH.id)!.elements[0]).toMatchObject({ x: 48, y: 56 });
    });

    /* The page has no layout, so the handle under test is put where the drawing shows it and the others out of reach. */
    const placeHandle = (kind: string, [x, y]: [number, number]): void => {
        page.host.querySelectorAll<HTMLElement>('[data-handle]').forEach((handle) => {
            const at = handle.dataset.handle === kind ? { x, y } : { x: 9000, y: 9000 };
            handle.getBoundingClientRect = () => new DOMRect(at.x - 4, at.y - 4, 8, 8);
        });
    };

    test('a handle dragged past the other side leaves a shape that can still be clicked', async () => {
        await act(async () => liveDrawing(SKETCH.id)!.select(['box']));
        placeHandle('e', [100, 30]);
        await drag([100, 30], [-50, 30]);
        expect(liveDrawing(SKETCH.id)!.elements[0]).toMatchObject({ x: -50, y: 0, w: 50, h: 60 });
    });

    test('a turned shape grows the way its handle is dragged, from the side across that stays put', async () => {
        await act(async () => {
            liveDrawing(SKETCH.id)!.replaceElements([{ ...FILLED, angle: Math.PI / 2 }]);
            liveDrawing(SKETCH.id)!.select(['box']);
        });
        // A quarter turn around (50, 30) puts the right side of the box at the bottom.
        placeHandle('e', [50, 80]);
        await drag([50, 80], [50, 130]);

        const { x, y, w, h } = liveDrawing(SKETCH.id)!.elements[0]!;
        expect([w, h]).toEqual([expect.closeTo(150), expect.closeTo(60)]);
        // Upright it runs from (20, -20) to (80, 130), so its center moved half of what it grew.
        expect([x + w / 2, y + h / 2]).toEqual([expect.closeTo(50), expect.closeTo(55)]);
    });

    test('the frame of several shapes holds a turned one, and is the frame a handle drags', async () => {
        const frame = (): number[] => {
            const { left, top, width, height } = page.host.querySelector<HTMLElement>('[data-handle]')!.parentElement!.style;

            return [left, top, width, height].map(parseFloat);
        };

        await act(async () => {
            // A quarter turn draws the second one from (230, -30) to (270, 70).
            liveDrawing(SKETCH.id)!.replaceElements([FILLED, { ...FILLED, id: 'turned', x: 200, w: 100, h: 40, angle: Math.PI / 2 }]);
            liveDrawing(SKETCH.id)!.select(['box', 'turned']);
        });
        expect(frame()).toEqual([0, -30, 270, 100].map((side) => expect.closeTo(side)));

        placeHandle('e', [270, 20]);
        await drag([270, 20], [540, 20]);
        expect(frame()).toEqual([0, -30, 540, 100].map((side) => expect.closeTo(side)));
    });

    test('shows the grab cursor for as long as Space is held', async () => {
        await act(async () => holdSpace());
        expect(surface().style.cursor).toBe('grab');
        await act(async () => releaseSpace());
        expect(surface().style.cursor).toBe('default');
    });
});

describe('what an extension adds to the export menu of a drawing', () => {
    const ran = contributeExportRow();

    test('stands below the exports of Ruimte, and an item of the view menu does not', async () => {
        await until(() => liveDrawing(SKETCH.id)?.elements.length === 1);
        await openExportMenu(page.host);

        expect(menuItem('Translate the view')).toBeNull();

        const items = [...document.querySelectorAll('[role^="menuitem"]')];
        expect(items.at(-1)).toBe(menuItem('Export to PDF')!);

        await clickOn(menuItem('Export to PDF'));
        expect(ran).toEqual([{ id: SKETCH.id, kind: 'drawing' }]);
    });

    test('is not there for an empty drawing, and leaves no line behind', async () => {
        await until(() => liveDrawing(SKETCH.id)?.elements.length === 1);
        await act(async () => {
            machine.emit('drawing.changed', { projectId: 'project-atlas', viewId: SKETCH.id, document: { ...DRAWN, rev: 4, elements: [] } });
        });
        await until(() => page.host.textContent?.includes(EMPTY_HINT) === true);
        await openExportMenu(page.host);

        expect(menuItem('Export to PDF')).toBeNull();
        // The one line is Ruimte's own, above the background.
        expect(document.querySelectorAll('[role="menu"] [role="separator"]')).toHaveLength(1);
    });

    test('names the drawing whose dock it is in, also while another cell has the focus', async () => {
        await page.unmount();
        workspace.close();
        workspace = await openFakeWorkspace(
            machine,
            { views: [SKETCH, OTHER] },
            {
                activeViewId: SKETCH.id,
                views: {},
                layout: {
                    columns: [
                        { cells: [{ viewId: SKETCH.id, size: 1 }], size: 0.5 },
                        { cells: [{ viewId: OTHER.id, size: 1 }], size: 0.5 }
                    ],
                    focus: { column: 0, cell: 0 }
                }
            }
        );
        page = mount();
        await page.renderApp();
        await until(() => liveDrawing(OTHER.id)?.elements.length === 1 && page.host.querySelectorAll('button[aria-label="Export"]').length === 2);

        // Bodies stand in a pool beside the cells, so their order says nothing about which one has the focus.
        for (const index of [0, 1]) {
            await clickOn(page.host.querySelectorAll('button[aria-label="Export"]')[index]!);
            await until(() => menuItem('Export to PDF') !== null);
            await clickOn(menuItem('Export to PDF'));
            await until(() => ran.length === index + 1 && menuItem('Export to PDF') === null);
        }

        expect(ran).toHaveLength(2);
        expect(ran).toContainEqual({ id: SKETCH.id, kind: 'drawing' });
        expect(ran).toContainEqual({ id: OTHER.id, kind: 'drawing' });
    });
});
