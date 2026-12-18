import { afterEach, describe, expect, test } from 'bun:test';
import { turnInView } from './turn-step';

const STRUCTURE = {
    'user-1': { id: 'user-1', kind: 'user', createdAt: 1, turnId: 'turn-1', text: 'a' },
    'user-2': { id: 'user-2', kind: 'user', createdAt: 3, turnId: 'turn-2', text: 'b' }
} as unknown as Parameters<typeof turnInView>[2];
const TURNS = ['turn-1', 'turn-2', 'turn-3'];

/* A thread whose rows sit at the given bottoms, since a test page has no layout. */
function thread(rows: Record<string, number>): HTMLElement {
    const scroller = document.createElement('div');
    scroller.getBoundingClientRect = () => ({ top: 100 }) as DOMRect;

    for (const [id, bottom] of Object.entries(rows)) {
        const row = document.createElement('div');
        row.dataset.itemId = id;
        row.getBoundingClientRect = () => ({ bottom }) as DOMRect;
        scroller.append(row);
    }

    return scroller;
}

afterEach(() => {
    document.body.replaceChildren();
});

describe('turnInView', () => {
    test('is the turn of the first row that ends below the top of the thread', () => {
        expect(turnInView(thread({ 'user-1': 60, 'user-2': 180 }), TURNS, STRUCTURE)).toBe('turn-2');
        expect(turnInView(thread({ 'user-1': 140, 'user-2': 300 }), TURNS, STRUCTURE)).toBe('turn-1');
    });

    test('reads the rows that open or fold a turn, which no item stands behind', () => {
        expect(turnInView(thread({ 'user-1': 60, 'start-turn-3': 200 }), TURNS, STRUCTURE)).toBe('turn-3');
        expect(turnInView(thread({ 'fold-turn-2': 200 }), TURNS, STRUCTURE)).toBe('turn-2');
    });

    test('skips a row that tells no turn and is null when none does', () => {
        expect(turnInView(thread({ 'mystery-row': 200, 'user-2': 300 }), TURNS, STRUCTURE)).toBe('turn-2');
        expect(turnInView(thread({ 'mystery-row': 200 }), TURNS, STRUCTURE)).toBeNull();
        expect(turnInView(thread({}), TURNS, STRUCTURE)).toBeNull();
    });
});
