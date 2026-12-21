import { describe, expect, test } from 'bun:test';
import type { CapturePointerSample, CaptureTarget } from '@ruimte/desktop-bridge';
import {
    CAPTURE_GRANT_MS,
    CaptureGrants,
    guestOfAsker,
    parseCaptureRect,
    parseCaptureTarget,
    PointerTrack,
    type CaptureAsker,
    type GuestContents
} from './page-capture';

interface Page {
    name: string;
}

interface Window {
    page: Page;
}

interface Guest extends GuestContents<Page> {
    window: Window | null;
    browser: boolean;
    destroyed: boolean;
    type: string;
}

const pageA: Page = { name: 'a' };
const pageB: Page = { name: 'b' };
const windowA: Window = { page: pageA };
const windowB: Window = { page: pageB };

function guest(host: Page | null, window: Window | null, overrides: Partial<Guest> = {}): Guest {
    const made: Guest = {
        window,
        browser: true,
        destroyed: false,
        type: 'webview',
        hostWebContents: host,
        isDestroyed: () => made.destroyed,
        getType: () => made.type,
        ...overrides
    };

    return made;
}

const asA: CaptureAsker<Page, Window> = { sender: pageA, senderWindow: windowA, mainFrame: true };

function allowed(candidate: Guest | null, asker: CaptureAsker<Page, Window> = asA): boolean {
    return guestOfAsker(
        candidate,
        asker,
        (g) => g.window,
        (g) => g.browser
    );
}

describe('parseCaptureTarget', () => {
    test('reads the window itself or a guest by id', () => {
        expect(parseCaptureTarget({ kind: 'window' })).toEqual({ kind: 'window' });
        expect(parseCaptureTarget({ kind: 'guest', webContentsId: 12 })).toEqual({ kind: 'guest', webContentsId: 12 });
    });

    test('and nothing else: no screen, no other window, no made-up id', () => {
        for (const value of [
            null,
            undefined,
            'window',
            { kind: 'screen' },
            { kind: 'desktop', id: 'screen:0:0' },
            { kind: 'camera' },
            { kind: 'guest' },
            { kind: 'guest', webContentsId: '12' },
            { kind: 'guest', webContentsId: 0 },
            { kind: 'guest', webContentsId: -1 },
            { kind: 'guest', webContentsId: 1.5 },
            { kind: 'guest', webContentsId: Number.NaN }
        ]) {
            expect(parseCaptureTarget(value)).toBeNull();
        }
    });
});

describe('guestOfAsker', () => {
    test('allows a browser guest the asking window hosts and draws', () => {
        expect(allowed(guest(pageA, windowA))).toBe(true);
    });

    test('refuses a guest of another window', () => {
        expect(allowed(guest(pageB, windowB))).toBe(false);
        // Hosted by another page but drawn in this window, or the other way around: both refused.
        expect(allowed(guest(pageB, windowA))).toBe(false);
        expect(allowed(guest(pageA, windowB))).toBe(false);
    });

    test('refuses what is no browser guest: a file preview, the window itself, a missing or destroyed one', () => {
        expect(allowed(guest(pageA, windowA, { browser: false }))).toBe(false);
        expect(allowed(guest(pageA, windowA, { type: 'window' }))).toBe(false);
        expect(allowed(guest(pageA, windowA, { destroyed: true }))).toBe(false);
        expect(allowed(null)).toBe(false);
    });

    test('refuses an ask from the guest itself or from a frame inside the page', () => {
        const fromGuest: CaptureAsker<Page, Window> = { sender: { name: 'guest' }, senderWindow: null, mainFrame: true };
        expect(allowed(guest(pageA, windowA), fromGuest)).toBe(false);
        expect(allowed(guest(pageA, windowA), { ...asA, mainFrame: false })).toBe(false);
    });
});

function clock(start = 1_000) {
    let now = start;

    return {
        now: () => now,
        advance: (ms: number) => {
            now += ms;
        }
    };
}

describe('CaptureGrants', () => {
    const window: CaptureTarget = { kind: 'window' };
    const guest7: CaptureTarget = { kind: 'guest', webContentsId: 7 };

    function grants() {
        const time = clock();
        const used: Array<[number, CaptureTarget]> = [];
        const ended: Array<[number, CaptureTarget]> = [];

        const table = new CaptureGrants({
            now: time.now,
            onUse: (id, target) => used.push([id, target]),
            onEnd: (id, target) => ended.push([id, target])
        });

        return { table, time, used, ended };
    }

    test('a window without a grant gets nothing', () => {
        const { table } = grants();
        expect(table.armed(1)).toBeNull();
        expect(table.take(1)).toBeNull();
    });

    test('a grant is taken once, by its own window', () => {
        const { table, used } = grants();
        table.arm(1, guest7);
        expect(table.armed(2)).toBeNull();
        expect(table.take(2)).toBeNull();
        expect(table.take(1)).toEqual(guest7);
        expect(table.take(1)).toBeNull();
        expect(table.armed(1)).toBeNull();
        expect(table.inUse(1)).toEqual(guest7);
        expect(used).toEqual([[1, guest7]]);
    });

    test('a grant lapses after ten seconds', () => {
        const { table, time } = grants();
        table.arm(1, window);
        time.advance(CAPTURE_GRANT_MS - 1);
        expect(table.armed(1)).toEqual(window);

        time.advance(1);
        expect(table.armed(1)).toBeNull();
        expect(table.take(1)).toBeNull();
    });

    test('arming again replaces the waiting grant', () => {
        const { table } = grants();
        table.arm(1, guest7);
        table.arm(1, window);
        expect(table.take(1)).toEqual(window);
    });

    test('ending takes back a grant that was never used, and ends one in use', () => {
        const { table, ended } = grants();
        const first = table.arm(1, window);
        table.end(1, first);
        expect(table.take(1)).toBeNull();
        expect(ended).toEqual([]);

        const second = table.arm(1, window);
        table.end(1, first);
        expect(table.take(1)).toEqual(window);

        // The late cleanup of a start that was called off leaves the next one of its target alone.
        table.end(1, first);
        table.end(2, second);
        expect(table.inUse(1)).toEqual(window);

        table.end(1, second);
        expect(table.inUse(1)).toBeNull();
        expect(ended).toEqual([[1, window]]);
    });

    test('a navigation or a close of the window clears both', () => {
        const { table, ended } = grants();
        table.arm(1, window);
        table.take(1);
        table.arm(1, guest7);
        table.drop(1);
        expect(table.armed(1)).toBeNull();
        expect(table.inUse(1)).toBeNull();
        expect(ended).toEqual([[1, window]]);
    });

    test('a guest that goes takes its grants with it in every window, and nothing else', () => {
        const { table, ended } = grants();
        table.arm(1, guest7);
        table.arm(2, guest7);
        table.take(2);
        table.arm(3, window);
        table.dropGuest(7);
        expect(table.armed(1)).toBeNull();
        expect(table.inUse(2)).toBeNull();
        expect(table.armed(3)).toEqual(window);
        expect(ended).toEqual([[2, guest7]]);
    });

    test('taking a new grant ends the one in use before', () => {
        const { table, ended } = grants();
        table.arm(1, guest7);
        table.take(1);
        table.arm(1, window);
        table.take(1);
        expect(ended).toEqual([[1, guest7]]);
        expect(table.inUse(1)).toEqual(window);
    });
});

describe('PointerTrack', () => {
    function track() {
        const samples: CapturePointerSample[] = [];
        const rounds: Array<() => void> = [];
        let cancelled = 0;

        const pointer = new PointerTrack(
            7,
            (sample) => samples.push(sample),
            (run) => {
                rounds.push(run);

                return () => {
                    cancelled += 1;
                };
            }
        );

        const flush = () => {
            for (const run of rounds.splice(0)) {
                run();
            }
        };

        return { pointer, samples, rounds, flush, cancelled: () => cancelled };
    }

    test('sends at most one sample per round, the latest', () => {
        const { pointer, samples, rounds, flush } = track();
        pointer.input({ type: 'mouseMove', x: 10, y: 20 });
        pointer.input({ type: 'mouseMove', x: 11, y: 21 });
        pointer.input({ type: 'mouseMove', x: 12, y: 22 });
        expect(rounds).toHaveLength(1);

        flush();
        expect(samples).toEqual([{ webContentsId: 7, x: 12, y: 22, cursor: 'default', pressed: false, inside: true }]);
    });

    test('carries the button and the shape, and says when the mouse left', () => {
        const { pointer, samples, flush } = track();
        pointer.input({ type: 'mouseDown', x: 5, y: 6 });
        pointer.cursor('hand');
        flush();
        pointer.input({ type: 'mouseUp', x: 5, y: 6 });
        flush();
        pointer.input({ type: 'mouseLeave' });
        flush();

        expect(samples.map((sample) => [sample.pressed, sample.cursor, sample.inside])).toEqual([
            [true, 'hand', true],
            [false, 'hand', true],
            [false, 'hand', false]
        ]);
    });

    test('reads no key and sends nothing that did not change', () => {
        const { pointer, rounds } = track();
        pointer.input({ type: 'keyDown' });
        pointer.input({ type: 'char' });
        pointer.input({ type: 'mouseMove' });
        pointer.input({ type: 'mouseMove', x: Number.NaN, y: 1 });
        expect(rounds).toHaveLength(0);

        pointer.cursor('default');
        expect(rounds).toHaveLength(0);
    });

    test('sends nothing after it stopped', () => {
        const { pointer, samples, flush, cancelled } = track();
        pointer.input({ type: 'mouseMove', x: 1, y: 1 });
        pointer.stop();
        expect(cancelled()).toBe(1);

        flush();
        pointer.input({ type: 'mouseMove', x: 2, y: 2 });
        flush();
        expect(samples).toEqual([]);
    });
});

describe('parseCaptureRect', () => {
    test('covers a rectangle in whole pixels', () => {
        expect(parseCaptureRect({ x: 10, y: 20, width: 300, height: 200 })).toEqual({ x: 10, y: 20, width: 300, height: 200 });
        expect(parseCaptureRect({ x: 10.5, y: 20.25, width: 100, height: 50.5 })).toEqual({ x: 10, y: 20, width: 101, height: 51 });
    });

    test('cuts what lies left of or above the window', () => {
        expect(parseCaptureRect({ x: -20, y: -10, width: 100, height: 50 })).toEqual({ x: 0, y: 0, width: 80, height: 40 });
    });

    test('refuses what is no rectangle', () => {
        for (const value of [
            null,
            {},
            { x: 0, y: 0, width: 0, height: 10 },
            { x: 0, y: 0, width: 10, height: -1 },
            { x: -50, y: 0, width: 10, height: 10 },
            { x: 0, y: 0, width: Number.POSITIVE_INFINITY, height: 10 },
            { x: 0, y: 0, width: 100_000, height: 10 },
            { x: '0', y: 0, width: 10, height: 10 }
        ]) {
            expect(parseCaptureRect(value)).toBeNull();
        }
    });
});
