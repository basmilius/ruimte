import { describe, expect, test } from 'bun:test';
import { PLACEMENT_GAP, rectsWithin, type PlacementSide, type ProjectCanvasView, type ProjectNode } from '@ruimte/contracts';
import { sideSpot } from './layout.ts';

function note(id: string, x: number, y: number, w: number, h: number): ProjectNode {
    return { id, kind: 'note', title: id, x, y, w, h };
}

describe('sideSpot', () => {
    test.each<[PlacementSide, ProjectNode, number]>([
        ['right', note('near', 900, 0, 100.4, 100), 1001 + PLACEMENT_GAP],
        ['left', note('near', -799.6, 0, 100, 100), -1601 - PLACEMENT_GAP],
        ['below', note('near', 0, 700, 100, 100.4), 801 + PLACEMENT_GAP],
        ['above', note('near', 0, -599.6, 100, 100), -1201 - PLACEMENT_GAP]
    ])('walks %s past a node with a fractional edge onto a whole pixel', (side, near, corner) => {
        const anchor = note('anchor', 0, 0, 100, 100);
        const canvas: ProjectCanvasView = { id: 'main', kind: 'canvas', name: 'Main', nodes: [anchor, near], edges: [], texts: [], layouts: [] };
        const spot = sideSpot(canvas, anchor, { w: 800.5, h: 600.5 }, side, { walk: true });

        expect(rectsWithin(spot, near, PLACEMENT_GAP)).toBe(false);
        expect(side === 'right' || side === 'left' ? spot.x : spot.y).toBe(corner);
    });
});
