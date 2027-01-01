import { describe, expect, test } from 'bun:test';
import type { PetNode } from './placement';
import { createVisitor, VISIT_GAP_MS, visitSpot, type VisitClock } from './visitor';

function fakeClock(random: () => number = () => 0.5) {
    let now = 0;
    let next = 1;
    const timers = new Map<number, { at: number; run: () => void }>();
    const clock: VisitClock = {
        setTimeout(run, ms) {
            const id = next++;
            timers.set(id, { at: now + ms, run });
            return id;
        },
        clearTimeout(handle) {
            timers.delete(handle as number);
        },
        random
    };
    const advance = (ms: number): void => {
        const until = now + ms;
        for (;;) {
            const due = [...timers].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
            if (due === undefined) {
                break;
            }
            timers.delete(due[0]);
            now = due[1].at;
            due[1].run();
        }
        now = until;
    };
    return { clock, advance, pending: () => timers.size };
}

describe('when a visitor comes', () => {
    test('never before the gap, once at it, and again only after another gap', () => {
        const { clock, advance } = fakeClock(() => 0);
        const visitor = createVisitor(clock);
        let visits = 0;
        visitor.host(() => {
            visits += 1;
        });
        advance(VISIT_GAP_MS.min - 1);
        expect(visits).toBe(0);
        advance(1);
        expect(visits).toBe(1);
        advance(VISIT_GAP_MS.min - 1);
        expect(visits).toBe(1);
        advance(1);
        expect(visits).toBe(2);
    });

    test('to the canvas that came last, or the one before it when that one passes', () => {
        const { clock, advance } = fakeClock(() => 0);
        const visitor = createVisitor(clock);
        const seen: string[] = [];
        visitor.host(() => {
            seen.push('first');
        });
        visitor.host((pass) => {
            seen.push('second');
            pass();
        });
        advance(VISIT_GAP_MS.min);
        expect(seen).toEqual(['second', 'first']);
    });

    test('to the canvas before it also when the last one looks first, but not once that one is gone', () => {
        const { clock, advance } = fakeClock(() => 0);
        const visitor = createVisitor(clock);
        const seen: string[] = [];
        const passes: (() => void)[] = [];
        const stopFirst = visitor.host(() => {
            seen.push('first');
        });
        visitor.host((pass) => {
            passes.push(pass);
        });
        advance(VISIT_GAP_MS.min);
        expect(seen).toEqual([]);
        passes[0]!();
        expect(seen).toEqual(['first']);
        advance(VISIT_GAP_MS.min);
        stopFirst();
        passes[1]!();
        expect(seen).toEqual(['first']);
    });

    test('one clock for two canvases, none once the last one goes, and one again for the next canvas', () => {
        const { clock, advance, pending } = fakeClock();
        const visitor = createVisitor(clock);
        const stopFirst = visitor.host(() => undefined);
        const stopSecond = visitor.host(() => undefined);
        expect(pending()).toBe(1);
        stopFirst();
        expect(pending()).toBe(1);
        stopSecond();
        expect(pending()).toBe(0);
        advance(VISIT_GAP_MS.max);
        expect(pending()).toBe(0);
        visitor.host(() => undefined);
        expect(pending()).toBe(1);
    });
});

describe('where a visitor stands', () => {
    const visible = { x: 0, y: 0, w: 1000, h: 800 };

    function node(id: string, kind: string, x: number, y: number, w: number, h: number, hidden = false): PetNode {
        return { id, kind, title: id, x, y, w, h, hidden, groupId: null };
    }

    test('above a node on screen, and never on a group or a node at the edge of the view', () => {
        const nodes = [node('group', 'group', 0, 100, 600, 600), node('edge', 'note', 0, 10, 200, 200), node('plan', 'note', 100, 300, 300, 200)];
        expect(visitSpot(nodes, visible, () => 0)).toEqual({ nodeId: 'plan', x: 124, y: 300 - 62 + 2 });
    });

    test('never where it would stand on another node', () => {
        const lower = node('lower', 'note', 100, 300, 300, 200);
        expect(visitSpot([node('upper', 'note', 100, 0, 300, 290), lower], visible, () => 0)).toBeNull();
        expect(visitSpot([node('upper', 'note', 100, 0, 300, 290, true), lower], visible, () => 0)?.nodeId).toBe('lower');
    });

    test('nowhere when no node is in view', () => {
        expect(visitSpot([node('far', 'note', 4000, 4000, 200, 200)], visible, () => 0)).toBeNull();
    });
});
