import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { HOLD_MS, nodeDragSession, spotUnder, type ClientPoint, type NodeDragHost, type NodeDragSurface, type NodeDropSpot } from './node-drag';

/* As much of an element as the lookup reads: its attributes and what it stands in. */
function element(attributes: Record<string, string>, parent: HTMLElement | null = null): HTMLElement {
    const named = (selector: string): string[] => [...selector.matchAll(/\[([\w-]+)\]/g)].map((match) => match[1]!);
    const dataset = Object.fromEntries(
        Object.entries(attributes).map(([name, value]) => [name.replace(/^data-/, '').replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase()), value])
    );
    const self = {
        attributes,
        parent,
        dataset,
        closest(selector: string) {
            for (let at: typeof self | null = self; at !== null; at = at.parent as unknown as typeof self | null) {
                if (named(selector).every((name) => name in at.attributes)) {
                    return at;
                }
            }
            return null;
        }
    };
    return self as unknown as HTMLElement;
}

const GRID = element({ 'data-split-grid': '' });
const SOURCE_CELL = element({ 'data-split-cell': '', 'data-view-id': 'main' }, GRID);
const OTHER_CELL = element({ 'data-split-cell': '', 'data-view-id': 'other' }, GRID);
const SOURCE_TAB = element({ 'data-tab-id': 'main' }, SOURCE_CELL);
const OTHER_TAB = element({ 'data-tab-id': 'other' }, SOURCE_CELL);
const FILE_TAB = element({ 'data-tab-id': 'notes.md' }, SOURCE_CELL);
const OTHER_ROW = element({ 'data-sidebar-row': 'other', 'data-view-id': 'other' });
const HIDDEN_ROW = element({ 'data-sidebar-row': 'hidden', 'data-view-id': 'hidden' });
const FOREIGN_ROW = element({ 'data-sidebar-row': 'elsewhere:other' });

const AT: ClientPoint = { clientX: 40, clientY: 60 };

describe('what the pointer is over', () => {
    test('a tab, a sidebar row and a cell name the view they stand for', () => {
        expect(spotUnder(element({}, OTHER_TAB))).toEqual({ viewId: 'other', place: 'tab', element: OTHER_TAB });
        expect(spotUnder(element({}, OTHER_ROW))).toEqual({ viewId: 'other', place: 'row', element: OTHER_ROW });
        expect(spotUnder(element({}, OTHER_CELL))).toEqual({ viewId: 'other', place: 'cell', element: OTHER_CELL });
    });

    test('a tab wins from the cell it stands in', () => {
        expect(spotUnder(OTHER_TAB)?.place).toBe('tab');
    });

    test('a row of another project, the grid and nothing at all are no place', () => {
        expect(spotUnder(FOREIGN_ROW)).toBeNull();
        expect(spotUnder(GRID)).toBeNull();
        expect(spotUnder(null)).toBeNull();
    });
});

interface Told {
    opened: NodeDropSpot[];
    dropped: [NodeDropSpot, ClientPoint][];
    back: [NodeDropSpot, ClientPoint][];
    chips: boolean[];
    lit: (NodeDropSpot | null)[];
    ended: number;
}

/*
 * A drag off the canvas `main`, over whatever `under` names, with every word it says written down.
 * `resumes` is whether that canvas can take its move back, which one that left the screen cannot.
 */
function drag(resumes = false): { session: ReturnType<typeof nodeDragSession>; told: Told; over(element: HTMLElement | null): void } {
    const told: Told = { opened: [], dropped: [], back: [], chips: [], lit: [], ended: 0 };
    let under: HTMLElement | null = null;
    const host: NodeDragHost = {
        sourceViewId: 'main',
        label: 'Note a',
        // The project has the canvases `main` and `other`; `hidden` is a hidden canvas and `notes.md` a file.
        takes: (viewId) => viewId === 'other',
        open: (spot) => told.opened.push(spot),
        drop: (spot, pointer) => told.dropped.push([spot, pointer]),
        resume: () => resumes,
        back: (spot, pointer) => told.back.push([spot, pointer])
    };
    const surface: NodeDragSurface = {
        spotAt: () => spotUnder(under),
        chip: (_, refused) => told.chips.push(refused),
        light: (spot) => told.lit.push(spot),
        end: () => {
            told.ended += 1;
        }
    };
    const session = nodeDragSession(host, surface);
    return {
        session,
        told,
        over(element) {
            under = element;
            session.move(AT);
        }
    };
}

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    jest.useRealTimers();
});

describe('a selection dragged off its canvas', () => {
    test('lights the tab, the sidebar row and the cell of another canvas', () => {
        const { told, over } = drag();
        for (const target of [OTHER_TAB, OTHER_ROW, OTHER_CELL]) {
            over(target);
            expect(told.lit.at(-1)?.element).toBe(target);
            expect(told.chips.at(-1)).toBe(false);
        }
    });

    test('refuses its own tab, a hidden canvas, a view that is no canvas and the page around them', () => {
        const { session, told, over } = drag();
        for (const refused of [SOURCE_TAB, HIDDEN_ROW, FILE_TAB, GRID, null]) {
            over(refused);
            expect(told.chips.at(-1)).toBe(true);
        }
        expect(told.lit.every((spot) => spot === null)).toBe(true);
        session.release(AT);
        expect(told.dropped).toEqual([]);
        expect(told.back).toEqual([]);
        expect(told.ended).toBe(1);
    });

    test('drops on what the pointer is over at the release', () => {
        const { session, told, over } = drag();
        over(OTHER_TAB);
        session.release({ clientX: 5, clientY: 6 });
        expect(told.dropped).toEqual([
            [
                { viewId: 'other', place: 'tab', element: OTHER_TAB },
                { clientX: 5, clientY: 6 }
            ]
        ]);
        expect(told.ended).toBe(1);
    });

    test('hands the move back to its own canvas once the pointer is over it again, and ends there', () => {
        const { session, told, over } = drag(true);
        over(GRID);
        const chips = told.chips.length;
        over(SOURCE_CELL);
        expect(told.ended).toBe(1);
        expect(told.chips).toHaveLength(chips);
        // The release is the canvas's own from here.
        session.release(AT);
        expect(told).toMatchObject({ dropped: [], back: [], ended: 1 });
    });

    test('a canvas that cannot take its move back gets the release as one move there, and lights nothing for it', () => {
        const { session, told, over } = drag();
        over(SOURCE_CELL);
        expect(told.chips.at(-1)).toBe(false);
        expect(told.lit.at(-1)).toBeNull();
        session.release(AT);
        expect(told.back).toEqual([[{ viewId: 'main', place: 'cell', element: SOURCE_CELL }, AT]]);
        expect(told.dropped).toEqual([]);
    });

    test('opens a tab or a sidebar row the pointer stays over, once', () => {
        for (const held of [OTHER_TAB, OTHER_ROW]) {
            const { told, over } = drag();
            over(held);
            jest.advanceTimersByTime(HOLD_MS - 1);
            // A move over the same tab is still the same stay.
            over(held);
            expect(told.opened).toEqual([]);
            jest.advanceTimersByTime(1);
            expect(told.opened.map((spot) => spot.element)).toEqual([held]);
            jest.advanceTimersByTime(HOLD_MS * 3);
            expect(told.opened).toHaveLength(1);
        }
    });

    test('opens nothing for a pointer that moved on, for a cell or after a release', () => {
        const { session, told, over } = drag();
        over(OTHER_TAB);
        jest.advanceTimersByTime(HOLD_MS - 1);
        over(GRID);
        jest.advanceTimersByTime(HOLD_MS);
        over(OTHER_CELL);
        jest.advanceTimersByTime(HOLD_MS);
        over(OTHER_ROW);
        session.release(AT);
        jest.advanceTimersByTime(HOLD_MS);
        expect(told.opened).toEqual([]);
        expect(told.dropped).toHaveLength(1);
    });

    test('lands in the cell a held tab opened, without the pointer moving again', () => {
        const { session, told, over } = drag();
        over(OTHER_TAB);
        jest.advanceTimersByTime(HOLD_MS);
        // The view opened under the pointer: the page changed and the pointer did not.
        over(OTHER_CELL);
        session.release(AT);
        expect(told.dropped.map(([spot]) => spot.place)).toEqual(['cell']);
    });

    test('ends on Escape with nothing moved and nothing opened after it', () => {
        const { session, told, over } = drag();
        over(OTHER_TAB);
        session.cancel();
        jest.advanceTimersByTime(HOLD_MS);
        session.release(AT);
        session.cancel();
        expect(told).toMatchObject({ opened: [], dropped: [], back: [], ended: 1 });
    });
});
