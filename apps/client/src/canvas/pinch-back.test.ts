import { afterEach, beforeEach, expect, jest, test } from 'bun:test';
import { createPinchBack, PINCH_IDLE_MS, type PinchBack } from '@/canvas/pinch-back';

let maximized: string | null;
let scales: number[];
let sprung: number;
let restores: string[];
let now: number;
let pinch: PinchBack;

function wheel(deltaY: number, { ctrlKey = true, contentPinches = false, after = 16 } = {}): boolean {
    now += after;

    return pinch.wheel({ deltaX: 0, deltaY, deltaMode: 0, ctrlKey, metaKey: false, timeStamp: now }, contentPinches);
}

beforeEach(() => {
    jest.useFakeTimers();
    maximized = 'plan';
    scales = [];
    sprung = 0;
    restores = [];
    now = 0;
    pinch = createPinchBack({
        maximized: () => maximized,
        follow: (_nodeId, scale) => scales.push(scale),
        springBack: () => sprung++,
        restore: (nodeId) => {
            maximized = null;
            restores.push(nodeId);
        }
    });
});

afterEach(() => {
    pinch.dispose();
    jest.useRealTimers();
});

test('follows the fingers and restores the node once, and keeps the rest of the pinch from the canvas', () => {
    wheel(10);
    wheel(10);
    expect(scales[0]!).toBeLessThan(1);
    expect(scales[1]!).toBeLessThan(scales[0]!);
    expect(restores).toEqual([]);

    wheel(10);
    expect(restores).toEqual(['plan']);

    // The tail goes on for longer than the pause that ends a pinch, and past a turn outward.
    for (let i = 0; i < 20; i++) {
        expect(wheel(i % 2 === 0 ? 4 : -4, { after: 20 })).toBe(true);
    }

    expect(restores).toEqual(['plan']);
    expect(wheel(4, { after: PINCH_IDLE_MS + 1 })).toBe(false);
});

test('springs back when the fingers stop early, and the next pinch starts over', () => {
    wheel(20);
    jest.advanceTimersByTime(PINCH_IDLE_MS);
    expect(sprung).toBe(1);

    wheel(20, { after: PINCH_IDLE_MS + 1 });
    expect(restores).toEqual([]);
});

test('a pinch outward does nothing, and gives no head start or debt to the way back', () => {
    wheel(-25);
    wheel(-25);
    expect(scales).toEqual([1, 1]);

    wheel(20);
    wheel(10);
    expect(restores).toEqual(['plan']);
});

test('no single event restores, and the notches of a mouse wheel never do', () => {
    wheel(39);

    for (let i = 0; i < 5; i++) {
        expect(wheel(100, { after: i === 0 ? PINCH_IDLE_MS + 1 : 16 })).toBe(false);
    }

    expect(restores).toEqual([]);
});

test('counts the events a busy window gets as one large one', () => {
    wheel(10);
    wheel(60);
    expect(restores).toEqual(['plan']);
});

test('leaves a scroll, a canvas without a maximized node and content with a pinch of its own alone', () => {
    expect(wheel(20, { ctrlKey: false })).toBe(false);
    expect(wheel(20, { contentPinches: true })).toBe(false);
    maximized = null;
    expect(wheel(20)).toBe(false);
    expect(scales).toEqual([]);
});
