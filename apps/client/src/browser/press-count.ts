interface Press {
    /* On the clock of the events, in milliseconds. */
    at: number;
    x: number;
    y: number;
    button: number;
}

interface CountedPress extends Press {
    /* 2 for the second press of a double click, 3 for the third of a triple click. */
    count: number;
}

const INTERVAL_MS = 500;
const DISTANCE_PX = 4;
const MAX_COUNT = 3;

/* Counted here, since a `pointerdown` always has 0 as its `detail`. */
export function countPress(before: CountedPress | null, press: Press): CountedPress {
    const follows =
        before !== null &&
        before.button === press.button &&
        press.at - before.at <= INTERVAL_MS &&
        Math.abs(press.x - before.x) <= DISTANCE_PX &&
        Math.abs(press.y - before.y) <= DISTANCE_PX;

    return { ...press, count: follows ? Math.min(before.count + 1, MAX_COUNT) : 1 };
}
