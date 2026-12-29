import { beforeEach, describe, expect, test } from 'bun:test';
import { createSplashWait, SHORTEST_SPLASH, SPLASH } from '@/splash/timeline';
import { ManualTimers } from '../../testing/manual-timers';

let timers: ManualTimers;
let spun: number;
let left: number;
let wait: ReturnType<typeof createSplashWait>;

beforeEach(() => {
    timers = new ManualTimers();
    spun = 0;
    left = 0;
    wait = createSplashWait({
        after: (ms, run) => void timers.set(run, ms),
        spin: () => {
            spun += 1;
        },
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

    test('an app that takes longer is shown once it is ready', () => {
        wait.begin(0);
        timers.tick(3000);
        expect(left).toBe(0);

        wait.appArrived();
        expect(left).toBe(1);
    });

    test('a slow start holds the word, with a spinner after four seconds', () => {
        wait.begin(0);
        timers.tick(3999);
        expect(spun).toBe(0);

        timers.tick(1);
        expect(spun).toBe(1);

        timers.tick(600_000);
        expect({ spun, left }).toEqual({ spun: 1, left: 0 });

        wait.appArrived();
        expect(left).toBe(1);
    });

    test('an app that is ready before that gets no spinner', () => {
        wait.begin(0);
        timers.tick(3900);
        wait.appArrived();
        timers.tick(60_000);
        expect(spun).toBe(0);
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
