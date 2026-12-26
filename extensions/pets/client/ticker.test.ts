import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { onPetTick, PET_AWAY_CHECK_MS, PET_TICK_MS } from './ticker';

const realDocument = Reflect.get(globalThis, 'document');

/* The two things the beat asks a page: whether it shows, and whether it has the keyboard. */
function standIn(page: { hidden: boolean; focused: boolean }): void {
    Reflect.set(globalThis, 'document', {
        get hidden() {
            return page.hidden;
        },
        hasFocus: () => page.focused
    });
}

beforeEach(() => {
    jest.useFakeTimers();
    standIn({ hidden: false, focused: true });
});

afterEach(() => {
    jest.useRealTimers();
    Reflect.set(globalThis, 'document', realDocument);
});

describe('the pets beat', () => {
    test('lands on the grid of the document clock, whenever the first pet came', () => {
        let beats = 0;
        jest.advanceTimersByTime(50);
        const stop = onPetTick(() => {
            beats += 1;
        });
        const counted: number[] = [];

        for (const step of [PET_TICK_MS - 51, 1, PET_TICK_MS - 1, 1]) {
            jest.advanceTimersByTime(step);
            counted.push(beats);
        }

        stop();

        expect(counted).toEqual([1, 2, 2, 3]);
    });

    test('stops once the last pet leaves, also when it leaves on a beat', () => {
        let beats = 0;
        const stop = onPetTick(() => {
            beats += 1;
            if (beats === 2) {
                stop();
            }
        });

        jest.advanceTimersByTime(PET_TICK_MS * 4);

        expect(beats).toBe(2);
        expect(jest.getTimerCount()).toBe(0);
    });

    test('holds still while the window is hidden or another one has the keyboard, and moves again once a person is back', () => {
        const page = { hidden: false, focused: true };
        standIn(page);
        let beats = 0;
        const stop = onPetTick(() => {
            beats += 1;
        });
        const counted: number[] = [];

        jest.advanceTimersByTime(PET_TICK_MS);
        counted.push(beats);
        page.focused = false;
        jest.advanceTimersByTime(PET_AWAY_CHECK_MS * 3);
        counted.push(beats);
        page.focused = true;
        page.hidden = true;
        jest.advanceTimersByTime(PET_AWAY_CHECK_MS * 3);
        counted.push(beats);
        page.hidden = false;
        jest.advanceTimersByTime(PET_AWAY_CHECK_MS + PET_TICK_MS);
        counted.push(beats);

        stop();

        // One when it came and one beat, then none until someone was back.
        expect(counted.slice(0, 3)).toEqual([2, 2, 2]);
        expect(counted[3]).toBeGreaterThan(2);
        expect(jest.getTimerCount()).toBe(0);
    });

    test('paints a pet that comes while the beat holds still, once', () => {
        standIn({ hidden: false, focused: false });
        let beats = 0;
        const stop = onPetTick(() => {
            beats += 1;
        });

        jest.advanceTimersByTime(PET_AWAY_CHECK_MS * 3);
        stop();

        expect(beats).toBe(1);
    });
});
