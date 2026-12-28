import { beforeEach, describe, expect, test } from 'bun:test';
import { EVERY_VIEW, HIDE_DEADLINE_MS, LIVE_DEADLINE_MS, PageSnapshots, usePageSnapshots } from '@/browser/page-snapshots';
import { ManualTimers } from '../../testing/manual-timers';
import { settleAll } from '../../testing/settle';

interface Pending {
    key: string;
    revealing: number;
    resolve(png: Uint8Array | null): void;
}

let captures: Pending[];
let timers: ManualTimers;
let revoked: string[];
let made: number;
let drawn: () => Promise<void>;
let snapshots: PageSnapshots;
let drawnFrames: number;

const PNG = new Uint8Array([1, 2, 3]);

/* Pages in a window macOS does not draw, so no frame ever comes. */
function inCoveredWindow(): PageSnapshots {
    return new PageSnapshots({
        capture: async () => PNG,
        shrink: async () => new Blob(['webp']),
        createUrl: () => 'blob:1',
        revokeUrl: () => undefined,
        timers,
        drawn: () => new Promise(() => undefined)
    });
}

beforeEach(() => {
    usePageSnapshots.setState({ byKey: {} });
    captures = [];
    timers = new ManualTimers();
    revoked = [];
    made = 0;
    drawn = async () => undefined;
    snapshots = new PageSnapshots({
        capture: (key) =>
            new Promise((resolve) => {
                captures.push({ key, revealing: usePageSnapshots.getState().byKey[key]?.revealing ?? 0, resolve });
            }),
        shrink: async () => new Blob(['webp']),
        createUrl: () => `blob:${++made}`,
        revokeUrl: (url) => revoked.push(url),
        timers,
        drawn: async () => {
            drawnFrames += 1;
            await drawn();
        }
    });
    drawnFrames = 0;
});

describe('a page on its way past the render distance', () => {
    test('is photographed while still drawn and goes once the picture is in', async () => {
        expect(snapshots.settle('a', true, 200)).toBe(false);
        expect(captures.map((capture) => [capture.key, capture.revealing])).toEqual([['a', 0]]);

        captures[0]!.resolve(PNG);
        await settleAll();
        expect(snapshots.of('a')).toMatchObject({ far: true, imageUrl: 'blob:1' });
        expect(snapshots.settle('a', true, 200)).toBe(true);
    });

    test('whose picture is under way at the deadline stays drawn until it is in, so the shell is never left waiting', async () => {
        snapshots.settle('a', true, 200);
        timers.tick(HIDE_DEADLINE_MS);
        expect(snapshots.of('a').far).toBe(false);

        captures[0]!.resolve(PNG);
        await settleAll();
        expect(snapshots.of('a')).toMatchObject({ far: true, imageUrl: 'blob:1' });
    });

    test('stays when the reason to go passed while its picture was taken', async () => {
        snapshots.judge(() => false);
        snapshots.settle('a', true, 200);
        captures[0]!.resolve(PNG);
        await settleAll();
        expect(snapshots.of('a').far).toBe(false);
    });

    test('throws away a picture that came back after the page came near again', async () => {
        snapshots.settle('a', true, 200);
        snapshots.settle('a', false, 200);
        captures[0]!.resolve(PNG);
        await settleAll();
        expect(snapshots.of('a')).toMatchObject({ far: false, imageUrl: null });
        timers.tick(HIDE_DEADLINE_MS);
        expect(snapshots.of('a').far).toBe(false);
    });

    test('comes back at once, and the next time it goes it is photographed again', async () => {
        snapshots.settle('a', true, 200);
        captures[0]!.resolve(PNG);
        await settleAll();
        expect(snapshots.settle('a', false, 200)).toBe(false);
        expect(snapshots.of('a').far).toBe(false);

        snapshots.settle('a', true, 200);
        captures[1]!.resolve(PNG);
        await settleAll();
        expect(snapshots.of('a').imageUrl).toBe('blob:2');
        expect(revoked).toEqual(['blob:1']);
    });
});

describe('pictures over many pages', () => {
    test('are taken two at a time, and a page that waited too long is drawn again for its picture', async () => {
        for (const key of ['a', 'b', 'c']) {
            snapshots.settle(key, true, 200);
        }
        expect(captures.map((capture) => capture.key)).toEqual(['a', 'b']);

        // At the deadline the page still in line goes; the two being photographed go once their pictures are in.
        timers.tick(HIDE_DEADLINE_MS);
        expect(['a', 'b', 'c'].map((key) => snapshots.of(key).far)).toEqual([false, false, true]);

        captures[0]!.resolve(PNG);
        await settleAll();
        expect(snapshots.of('a').far).toBe(true);
        expect(captures.map((capture) => [capture.key, capture.revealing])).toEqual([
            ['a', 0],
            ['b', 0],
            ['c', 1]
        ]);
        captures[2]!.resolve(PNG);
        await settleAll();
        expect(snapshots.of('c')).toMatchObject({ imageUrl: 'blob:2', revealing: 0 });
    });

    test('one at a time per page: a refresh waits for the picture in flight', async () => {
        snapshots.settle('a', true, 200);
        captures[0]!.resolve(PNG);
        await settleAll();
        snapshots.refresh('a');
        snapshots.refresh('a');
        await settleAll();
        expect(captures).toHaveLength(2);
        captures[1]!.resolve(PNG);
        await settleAll();
        expect(captures).toHaveLength(3);
        expect(captures[2]!.revealing).toBe(1);
    });
});

describe('a page that goes away', () => {
    test('lets go of its picture, and one that comes back for it later is ignored', async () => {
        snapshots.settle('a', true, 200);
        captures[0]!.resolve(PNG);
        await settleAll();
        snapshots.refresh('a');
        snapshots.keep([]);
        expect(revoked).toEqual(['blob:1']);
        expect(usePageSnapshots.getState().byKey.a).toBeUndefined();

        await settleAll();
        // The page went before it was drawn again, so nothing was asked of the shell.
        expect(captures).toHaveLength(1);
        expect(usePageSnapshots.getState().byKey.a).toBeUndefined();
        expect(made).toBe(1);
    });

    test('and opens again under the same key never takes a picture meant for the one before', async () => {
        snapshots.settle('a', true, 200);
        snapshots.keep([]);
        snapshots.settle('a', true, 200);
        captures[0]!.resolve(PNG);
        await settleAll();
        expect(snapshots.of('a')).toMatchObject({ far: false, imageUrl: null });

        captures[1]!.resolve(PNG);
        await settleAll();
        expect(snapshots.of('a')).toMatchObject({ far: true, imageUrl: 'blob:1' });
    });
});

describe('a picture an agent asks for', () => {
    test('of a near page is taken as it is, and of a far page while it is drawn again', async () => {
        void snapshots.photograph('a');
        expect(captures[0]!.revealing).toBe(1);
        captures[0]!.resolve(PNG);

        snapshots.settle('b', true, 200);
        captures[1]!.resolve(PNG);
        await settleAll();
        expect(snapshots.of('b').far).toBe(true);
        const shot = snapshots.photograph('b');
        await settleAll();
        const reveal = captures.find((capture) => capture.key === 'b' && capture.revealing === 1);
        expect(reveal).toBeDefined();
        reveal!.resolve(PNG);
        expect(await shot).toBe(PNG);
        expect(snapshots.of('b').revealing).toBe(0);
    });

    test('keeps a page drawn that its own picture sends far meanwhile', async () => {
        snapshots.settle('a', true, 200);
        const shot = snapshots.photograph('a');
        captures[0]!.resolve(PNG);
        await settleAll();
        expect(snapshots.of('a')).toMatchObject({ far: true, revealing: 1 });

        captures[1]!.resolve(PNG);
        expect(await shot).toBe(PNG);
        expect(snapshots.of('a').revealing).toBe(0);
    });

    test('of a far page in a window macOS does not draw waits a bounded time for a frame', async () => {
        const stalled = inCoveredWindow();
        stalled.settle('a', true, 200);
        await settleAll();
        expect(stalled.of('a').far).toBe(true);

        let shot: Uint8Array | null = null;
        void stalled.photograph('a').then((image) => {
            shot = image;
        });
        timers.tick(LIVE_DEADLINE_MS);
        await settleAll();
        expect(shot).toBe(PNG as never);
        expect(stalled.of('a').revealing).toBe(0);
    });
});

/* What the parking layer does on its next pass: the distance rule, with the recording's hold in it. */
function layerPass(key: string, belowLine: boolean, width = 960, height = 540): void {
    const wantsFar = belowLine && !snapshots.recording(key, 'canvas', true);
    const far = snapshots.settle(key, wantsFar, 200);
    snapshots.placed(key, far ? null : { width, height });
}

async function hiddenPage(key: string): Promise<void> {
    layerPass(key, true);
    captures.at(-1)!.resolve(PNG);
    await settleAll();
    layerPass(key, true);
    expect(snapshots.of(key).far).toBe(true);
    expect(snapshots.sizeOf(key)).toBeNull();
}

describe('a page a recording starts on', () => {
    test('far past the render distance at 23% zoom comes back and is drawn before the recording opens it', async () => {
        await hiddenPage('a');
        let ready = false;

        const started = snapshots.live('a', new AbortController().signal).then((release) => {
            ready = true;

            return release;
        });

        await settleAll();
        expect(ready).toBe(false);
        // The hold reached the layer: the distance rule no longer wants the page gone.
        expect(snapshots.recording('a', 'canvas', true)).toBe(true);

        layerPass('a', true);
        await settleAll();
        const release = await started;
        expect(snapshots.of('a').far).toBe(false);
        expect(snapshots.sizeOf('a')).toEqual({ width: 960, height: 540 });
        expect(drawnFrames).toBe(1);
        expect(timers.size).toBe(0);

        release();
        release();
        expect(snapshots.recording('a', 'canvas', true)).toBe(false);

        layerPass('a', true);
        // Back under the distance rule, it goes once its picture is in, as any page does.
        captures.at(-1)!.resolve(PNG);
        await settleAll();
        expect(snapshots.of('a').far).toBe(true);
    });

    test('that is never drawn gives up after the deadline and lets the distance rule have the page again', async () => {
        await hiddenPage('a');
        const started = snapshots.live('a', new AbortController().signal);
        let failure: unknown = null;

        started.catch((error: unknown) => {
            failure = error;
        });

        // Folded, say: the layer passes but has nothing to draw.
        snapshots.placed('a', null);
        timers.tick(LIVE_DEADLINE_MS - 1);
        await settleAll();
        expect(failure).toBeNull();

        timers.tick(1);
        await settleAll();
        expect(String(failure)).toContain('page-not-drawn');
        expect(snapshots.recording('a', 'canvas', true)).toBe(false);
        expect(drawnFrames).toBe(0);
    });

    test('in a window macOS does not draw goes on after the deadline rather than waiting for a frame for good', async () => {
        const stalled = inCoveredWindow();

        stalled.placed('a', { width: 960, height: 540 });
        let ready = false;

        void stalled.live('a', new AbortController().signal).then(() => {
            ready = true;
        });

        await settleAll();
        expect(ready).toBe(false);

        timers.tick(LIVE_DEADLINE_MS);
        await settleAll();
        expect(ready).toBe(true);
        expect(stalled.recording('a', 'canvas', false)).toBe(true);
    });

    test('called off before the page was drawn lets go at once', async () => {
        await hiddenPage('a');
        const stop = new AbortController();
        const started = snapshots.live('a', stop.signal);
        stop.abort(new Error('stopped'));
        await expect(started).rejects.toThrow('stopped');
        expect(snapshots.recording('a', 'canvas', true)).toBe(false);
        expect(timers.size).toBe(0);
    });

    test('that went away while it was drawn again fails rather than opening a source on nothing', async () => {
        const started = snapshots.live('a', new AbortController().signal);
        snapshots.placed('a', { width: 960, height: 540 });
        snapshots.forget('a');
        await expect(started).rejects.toThrow('page-hidden');
        expect(snapshots.hasPage('a')).toBe(false);
    });
});

describe('a recording of a view or the whole window', () => {
    test('holds the pages in sight of that view live, and of every view for the window', () => {
        const view = snapshots.holdView('canvas');
        expect(snapshots.recording('a', 'canvas', true)).toBe(true);
        expect(snapshots.recording('a', 'canvas', false)).toBe(false);
        expect(snapshots.recording('a', 'other', true)).toBe(false);

        const window = snapshots.holdView(EVERY_VIEW);
        view();
        expect(snapshots.recording('a', 'other', true)).toBe(true);

        window();
        expect(snapshots.recording('a', 'canvas', true)).toBe(false);
    });

    test('tells the layer when a hold starts or ends, and two holds never let go of each other', () => {
        let told = 0;

        const off = snapshots.subscribeHolds(() => {
            told += 1;
        });

        const first = snapshots.holdPage('a');
        const second = snapshots.holdPage('a');
        first();
        expect(snapshots.recording('a', 'x', false)).toBe(true);

        second();
        expect(snapshots.recording('a', 'x', false)).toBe(false);
        expect(told).toBe(4);

        off();
    });
});

test('drops a screenshot after revocation or replacement while the guest capture is pending', async () => {
    let current = true;
    const revokedShot = snapshots.photograph('a', () => current);
    current = false;
    captures[0]!.resolve(PNG);
    expect(await revokedShot).toBeNull();

    const replacedShot = snapshots.photograph('b');
    snapshots.forget('b');
    const freshShot = snapshots.photograph('b');
    captures[1]!.resolve(PNG);
    expect(await replacedShot).toBeNull();
    expect(snapshots.of('b').revealing).toBe(1);
    captures[2]!.resolve(PNG);
    expect(await freshShot).toBe(PNG);
});

test('a guest that stays undrawn fails promptly without serving its old plate', async () => {
    snapshots.settle('a', true, 200);
    captures[0]!.resolve(PNG);
    await settleAll();
    expect(snapshots.of('a').imageUrl).toBe('blob:1');

    const frame = Promise.withResolvers<void>();
    drawn = () => frame.promise;
    const shot = snapshots.photograph('a', () => true);
    timers.tick(HIDE_DEADLINE_MS);
    expect(await shot).toBeNull();
    expect(snapshots.of('a').revealing).toBe(0);
    frame.resolve();
    await settleAll();
    expect(captures).toHaveLength(1);
    expect(snapshots.of('a').imageUrl).toBe('blob:1');
});
