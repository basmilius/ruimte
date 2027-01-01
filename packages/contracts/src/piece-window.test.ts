import { expect, test } from 'bun:test';
import { PieceWindow } from './piece-window.ts';

const PIECE = 256 * 1024;

/* Sends pieces over a line of `mbit` with `rtt` between asking and the first byte, and answers the window it ended on and what it took. */
function transfer(mbit: number, rtt: number, pieces: number): { size: number; ms: number } {
    let clock = 0;
    let free = 0;
    let asked = 0;
    const window = new PieceWindow(3, 16, 100, () => clock);
    const arriving: { at: number; landed: () => void }[] = [];
    const transmit = (PIECE * 8) / (mbit * 1000);

    for (let landed = 0; landed < pieces; landed += 1) {
        while (arriving.length < window.size && asked < pieces) {
            free = Math.max(free, clock + rtt / 2) + transmit;
            arriving.push({ at: free + rtt / 2, landed: window.send() });
            asked += 1;
        }

        const piece = arriving.shift()!;
        clock = piece.at;
        piece.landed();
    }

    return { size: window.size, ms: clock };
}

test('grows until a line far away is full, and no further', () => {
    const { size, ms } = transfer(100, 100, 256);

    // Five pieces fill it, and a few more keep it full.
    expect(size).toBeGreaterThanOrEqual(5);
    expect(size).toBeLessThanOrEqual(12);
    // 64 MB at 100 Mbit takes 5.4 s; three pieces at a time would take 8.6 s.
    expect(ms).toBeLessThan(6500);
});

test('stays small on a line that three pieces already fill', () => {
    expect(transfer(10, 20, 64).size).toBe(3);
});

test('never passes its maximum', () => {
    expect(transfer(10_000, 200, 512).size).toBe(16);
});
