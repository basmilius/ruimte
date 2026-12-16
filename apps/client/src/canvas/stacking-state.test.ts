import { describe, expect, test } from 'bun:test';
import { advanceStacking, orderedGroupIds } from '@/canvas/stacking-state';
import { nodesOverBrowsers, stackingOrder, type StackedNode } from '@/surface/canvas/stacking';

function at(kind: StackedNode['kind'], x: number, y: number, w = 200, h = 160): StackedNode {
    return { kind, x, y, w, h };
}

function assertMatchesStackingOrder(nodes: Record<string, StackedNode>, order: string[], z: Readonly<Record<string, number>>): void {
    const reference = stackingOrder(nodes, order);
    const ids = Object.keys(reference);

    expect(Object.keys(z).sort()).toEqual(ids.sort());

    for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j < ids.length; j++) {
            const first = ids[i]!;
            const second = ids[j]!;

            expect(Math.sign(z[first]! - z[second]!)).toBe(Math.sign(reference[first]! - reference[second]!));
        }
    }
}

describe('advanceStacking', () => {
    test('bringing a node to front only bumps that node and leaves every sibling z unchanged', () => {
        const nodes: Record<string, StackedNode> = {
            g: at('group', 0, 0, 800, 600),
            a: at('note', 20, 20),
            b: at('note', 100, 100),
            c: at('note', 180, 180)
        };
        const initialOrder = ['g', 'a', 'b', 'c'];
        const first = advanceStacking(null, initialOrder, orderedGroupIds(nodes, initialOrder));

        expect(first.z).toEqual({ g: 1, a: 2, b: 3, c: 4 });
        expect(first.groupTopZ).toBe(1);
        expect(first.topZ).toBe(4);

        const secondOrder = ['g', 'b', 'c', 'a'];
        const second = advanceStacking(first, secondOrder, orderedGroupIds(nodes, secondOrder));

        expect(second.z).toEqual({ g: 1, b: 3, c: 4, a: 5 });
        expect(second.z.g).toBe(first.z.g);
        expect(second.z.b).toBe(first.z.b);
        expect(second.z.c).toBe(first.z.c);
        expect(second.topZ).toBe(5);
        assertMatchesStackingOrder(nodes, secondOrder, second.z);

        const thirdOrder = ['g', 'c', 'a', 'b'];
        const third = advanceStacking(second, thirdOrder, orderedGroupIds(nodes, thirdOrder));

        expect(third.z).toEqual({ g: 1, c: 4, a: 5, b: 6 });
        expect(third.z.g).toBe(second.z.g);
        expect(third.z.c).toBe(second.z.c);
        expect(third.z.a).toBe(second.z.a);
        assertMatchesStackingOrder(nodes, thirdOrder, third.z);
    });

    test('preserves browser layering relative to nodesOverBrowsers across bringToFront transitions', () => {
        const nodes: Record<string, StackedNode> = {
            page: at('browser', 0, 0, 400, 300),
            note: at('note', 100, 100, 200, 200),
            chat: at('chat', 150, 150, 200, 200)
        };
        const empty = new Set<string>();
        const initialOrder = ['page', 'note', 'chat'];
        const initial = advanceStacking(null, initialOrder, orderedGroupIds(nodes, initialOrder));

        expect(nodesOverBrowsers(nodes, initialOrder, empty, empty).page).toHaveLength(2);
        expect(initial.z.note!).toBeGreaterThan(initial.z.page!);
        expect(initial.z.chat!).toBeGreaterThan(initial.z.page!);

        const frontedBrowserOrder = ['note', 'chat', 'page'];
        const frontedBrowser = advanceStacking(initial, frontedBrowserOrder, orderedGroupIds(nodes, frontedBrowserOrder));

        expect(nodesOverBrowsers(nodes, frontedBrowserOrder, empty, empty)).toEqual({});
        expect(frontedBrowser.z.page!).toBeGreaterThan(frontedBrowser.z.note!);
        expect(frontedBrowser.z.page!).toBeGreaterThan(frontedBrowser.z.chat!);
        expect(frontedBrowser.z.note).toBe(initial.z.note);
        expect(frontedBrowser.z.chat).toBe(initial.z.chat);
        assertMatchesStackingOrder(nodes, frontedBrowserOrder, frontedBrowser.z);

        const frontedNoteOrder = ['chat', 'page', 'note'];
        const frontedNote = advanceStacking(frontedBrowser, frontedNoteOrder, orderedGroupIds(nodes, frontedNoteOrder));

        expect(nodesOverBrowsers(nodes, frontedNoteOrder, empty, empty).page).toHaveLength(1);
        expect(frontedNote.z.note!).toBeGreaterThan(frontedNote.z.page!);
        expect(frontedNote.z.chat!).toBeLessThan(frontedNote.z.page!);
        expect(frontedNote.z.page).toBe(frontedBrowser.z.page);
        expect(frontedNote.z.chat).toBe(frontedBrowser.z.chat);
        assertMatchesStackingOrder(nodes, frontedNoteOrder, frontedNote.z);
    });

    test('keeps nested groups under non-groups and returns the same reference when z-indexes are unchanged', () => {
        const nodes: Record<string, StackedNode> = {
            outer: at('group', 0, 0, 600, 500),
            inner: at('group', 40, 60, 400, 320),
            card: at('note', 80, 120)
        };
        const order = ['inner', 'card', 'outer'];
        const first = advanceStacking(null, order, orderedGroupIds(nodes, order));

        expect(first.z.outer!).toBeLessThan(first.z.inner!);
        expect(first.z.inner!).toBeLessThanOrEqual(first.groupTopZ);
        expect(first.z.card!).toBeGreaterThan(first.groupTopZ);
        assertMatchesStackingOrder(nodes, order, first.z);

        // Moving outer to the end of `order` does not change group nesting order or any z-index.
        const reordered = ['inner', 'card', 'outer'];
        const second = advanceStacking(first, reordered, orderedGroupIds(nodes, reordered));

        expect(second).toBe(first);
    });

    test('handles prototype-like node ids as own keys', () => {
        const nodes = Object.fromEntries([
            ['__proto__', at('group', 0, 0)],
            ['a', at('note', 0, 0)]
        ]);
        const order = ['a', '__proto__'];
        const stacking = advanceStacking(null, order, orderedGroupIds(nodes, order));

        expect(Object.hasOwn(stacking.z, '__proto__')).toBe(true);
        expect(Object.getPrototypeOf(stacking.z)).toBe(Object.prototype);
        expect(stacking.z['__proto__']).toBe(1);
        expect(stacking.z.a).toBe(2);
    });
});
