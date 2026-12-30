import { beforeEach, describe, expect, test } from 'bun:test';
import { createSplashWait, SHORTEST_SPLASH, SPLASH } from '@/splash/timeline';
import { ManualTimers } from '../../testing/manual-timers';

let timers: ManualTimers;
let left: number;
let wait: ReturnType<typeof createSplashWait>;

beforeEach(() => {
    timers = new ManualTimers();
    left = 0;
    wait = createSplashWait({
        after: (ms, run) => void timers.set(run, ms),
        leave: () => {
            left += 1;
        }
    });
});

describe('the wait of the splash screen', () => {
    test('an app that is ready at once waits until the whole animation has shown', () => {
        expect(SHORTEST_SPLASH).toBe(1700);

        wait.appArrived();
        wait.begin(0);
        timers.tick(SHORTEST_SPLASH - SPLASH.ends - 1);
        expect(left).toBe(0);

        timers.tick(1);
        expect(left).toBe(1);
    });

    test('a page that is drawn later holds the word until then, however long that takes', () => {
        wait.begin(0);
        timers.tick(600_000);
        expect(left).toBe(0);

        wait.appArrived();
        expect(left).toBe(1);
    });

    test('leaves once, whatever happens after it', () => {
        wait.begin(0);
        wait.appArrived();
        timers.tick(SPLASH.leaves);
        wait.appArrived();
        timers.tick(60_000);
        expect(left).toBe(1);
    });

    test('counts the time the light was on its way before the page heard of it', () => {
        wait.appArrived();
        wait.begin(400);
        timers.tick(SPLASH.leaves - 401);
        expect(left).toBe(0);

        timers.tick(1);
        expect(left).toBe(1);
    });
});
