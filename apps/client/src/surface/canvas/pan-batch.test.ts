import { describe, expect, test } from 'bun:test';
import { createManualFrames } from '../../../testing/manual-frames';
import { createPanBatch } from './pan-batch';

describe('a pan batched per frame', () => {
    test('moves the camera once per frame by the sum of the wheel events', () => {
        const { clock, tick } = createManualFrames();
        const moves: [number, number][] = [];
        const batch = createPanBatch((dx, dy) => moves.push([dx, dy]), clock);
        batch.add({ dx: 1, dy: 2 });
        batch.add({ dx: 3, dy: 4 });
        batch.add({ dx: -1, dy: 0 });
        expect(moves).toEqual([]);
        tick();
        expect(moves).toEqual([[3, 6]]);
        batch.add({ dx: 5, dy: 5 });
        tick();
        expect(moves).toEqual([
            [3, 6],
            [5, 5]
        ]);
    });

    test('a flush applies what waits at once and leaves no frame behind', () => {
        const { clock, tick, pending } = createManualFrames();
        const moves: [number, number][] = [];
        const batch = createPanBatch((dx, dy) => moves.push([dx, dy]), clock);
        batch.add({ dx: 2, dy: 0 });
        batch.flush();
        expect(moves).toEqual([[2, 0]]);
        expect(pending()).toBe(0);
        tick();
        batch.flush();
        expect(moves).toEqual([[2, 0]]);
    });

    test('leaves the camera alone when the events of a frame cancel out', () => {
        const { clock, tick } = createManualFrames();
        const moves: [number, number][] = [];
        const batch = createPanBatch((dx, dy) => moves.push([dx, dy]), clock);
        batch.add({ dx: 2, dy: -1 });
        batch.add({ dx: -2, dy: 1 });
        tick();
        expect(moves).toEqual([]);
    });
});
