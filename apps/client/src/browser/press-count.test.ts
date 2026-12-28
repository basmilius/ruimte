import { expect, test } from 'bun:test';
import { countPress } from './press-count';

const FIRST = countPress(null, { at: 1_000, x: 40, y: 40, button: 0 });

test('counts presses of one button that follow each other on one spot, up to a triple click', () => {
    const second = countPress(FIRST, { at: 1_300, x: 42, y: 39, button: 0 });
    const third = countPress(second, { at: 1_600, x: 42, y: 39, button: 0 });
    const fourth = countPress(third, { at: 1_900, x: 42, y: 39, button: 0 });

    expect([FIRST, second, third, fourth].map((press) => press.count)).toEqual([1, 2, 3, 3]);
});

test('starts over for a press that is late, elsewhere or of another button', () => {
    expect(countPress(FIRST, { at: 1_501, x: 40, y: 40, button: 0 }).count).toBe(1);
    expect(countPress(FIRST, { at: 1_100, x: 45, y: 40, button: 0 }).count).toBe(1);
    expect(countPress(FIRST, { at: 1_100, x: 40, y: 40, button: 2 }).count).toBe(1);
});
