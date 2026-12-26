import { expect, test } from 'bun:test';
import { mapLimited } from './map-limited.ts';

test('works on a few items at a time, each answer in its place', async () => {
    let running = 0;
    let most = 0;
    const answers = await mapLimited([1, 2, 3, 4, 5, 6, 7], 3, async (value) => {
        running += 1;
        most = Math.max(most, running);
        await Promise.resolve();
        running -= 1;

        return value * 10;
    });

    expect(answers).toEqual([10, 20, 30, 40, 50, 60, 70]);
    expect(most).toBe(3);
    expect(await mapLimited([], 3, async () => 1)).toEqual([]);
});
