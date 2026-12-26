import { expect, test } from 'bun:test';
import { firstInOrder } from './ordered.ts';

test('the first items come in order, up to a limit of any size', () => {
    const items = [8, 3, 6, 1, 7, 4, 2, 5];

    for (const limit of [0, 1, 3, 8, 20]) {
        expect(firstInOrder([...items], (left, right) => left - right, limit)).toEqual([1, 2, 3, 4, 5, 6, 7, 8].slice(0, limit));
    }
});
