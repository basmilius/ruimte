import { beforeEach, describe, expect, test } from 'bun:test';
import type { CaptureGrant, CaptureTarget } from '@ruimte/desktop-bridge';
import { PageSnapshots, usePageSnapshots } from '@/browser/page-snapshots';
import type { AimWorld } from '@/capture/sources/aim';
import { DRAWN_DEADLINE_MS, GONE_GRACE_MS } from '@/capture/sources/opened';
import { openerFor, screenshotOf, wholePixels, type SourceEnv } from '@/capture/sources/sources';
import type { SourceEndReason } from '@/capture/types';
import type { CanvasNode } from '@/state/canvas';

const KEY = 'local:web';
const PNG = new Uint8Array([137, 80, 78, 71]);

class FakeTrack extends EventTarget {
    stopped = false;
    readonly settings: Record<string, unknown>;

    constructor(settings: Record<string, unknown>) {
        super();
        this.settings = settings;
    }

    stop(): void {
        this.stopped = true;
    }

    constraints: unknown = null;

    async cropTo(): Promise<void> {}

    async applyConstraints(constraints: unknown): Promise<void> {
        this.constraints = constraints;
    }

    getSettings(): Record<string, unknown> {
        return this.settings;
    }
}

function fakeStream(track: FakeTrack): MediaStream {
    return { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream;
}

let clock: number;
let timers: Map<number, { run: () => void; at: number }>;
let nextTimer: number;
let snapshots: PageSnapshots;
let armed: CaptureTarget[];
let ended: number[];
let grant: CaptureGrant | null;
let asked: unknown[];
let tracks: FakeTrack[];
let zoom: number;
let collapsed: boolean;
let pageGone: boolean;
let captured: string[];

function tick(ms: number): void {
    clock += ms;

    for (const [id, timer] of [...timers]) {
        if (timer.at <= clock) {
            timers.delete(id);
            timer.run();
        }
    }
}

async function settleAll(): Promise<void> {
    for (let i = 0; i < 10; i++) {
        await Promise.resolve();
    }
}

const fakeTimers = {
    set: (run: () => void, ms: number) => {
        nextTimer += 1;
        timers.set(nextTimer, { run, at: clock + ms });

        return nextTimer;
    },
    clear: (timer: unknown) => {
        timers.delete(timer as number);
    }
};

/*
 * The parking layer in one function: a page held by a recording is drawn at its size before the camera,
 * whatever the zoom, and a page past the render distance (23% here) or folded is not drawn.
 */
function layerPass(): void {
    if (pageGone) {
        snapshots.forget(KEY);

        return;
    }

    const node = { w: 962, h: 618 };
    const size = { width: node.w - 2, height: node.h - 2 - 39 - 37 };

    if (collapsed) {
        snapshots.placed(KEY, null);

        return;
    }

    const wantsFar = zoom < 0.33 && !snapshots.recording(KEY, 'canvas', true);
    const far = snapshots.settle(KEY, wantsFar, 200);
    snapshots.placed(KEY, far ? null : size);
}

function world(): AimWorld {
    const nodes: Record<string, CanvasNode> = pageGone
        ? {}
        : { web: { id: 'web', kind: 'browser', title: 'Browser', x: 0, y: 0, w: 962, h: 618 } as CanvasNode };

    return {
        windowSize: () => ({ width: 1440, height: 900 }),
        cells: () => [{ viewId: 'canvas', box: { x: 0, y: 40, width: 1440, height: 860 } }],
        canvas: () => ({ nodes, order: Object.keys(nodes), hidden: new Set(), maximizedId: null, camera: { x: 0, y: 0, zoom } }),
        view: () => ({ id: 'canvas', kind: 'canvas', name: 'Canvas', nodes: [], texts: [], edges: [], layouts: [] }),
        looseLabel: () => null,
        projectName: () => 'Ruimte Dev',
        page: () => ({ title: 'Ruimte', failed: false })
    };
}

function env(): SourceEnv {
    const stream = {
        bridge: {
            armCapture: async (target: CaptureTarget) => {
                armed.push(target);

                return grant === null ? null : { ...grant, id: armed.length };
            },
            endCapture: (id: number) => {
                ended.push(id);
            }
        },
        displayMedia: async (constraints: DisplayMediaStreamOptions) => {
            asked.push(constraints);
            const track = new FakeTrack({ cursor: 'motion' });
            tracks.push(track);

            return fakeStream(track);
        },
        devicePixelRatio: () => 2,
        cropTarget: null,
        restrictionTarget: null
    };

    return {
        bridge: { ...stream.bridge, captureWindow: async () => PNG },
        stream,
        world: world(),
        pages: snapshots,
        timers: fakeTimers,
        pageKey: (nodeId) => (nodeId === 'web' && !pageGone ? KEY : null),
        webContentsId: () => 42,
        element: () => null,
        drawn: async () => undefined,
        layoutChanges: []
    };
}

beforeEach(() => {
    usePageSnapshots.setState({ byKey: {} });
    clock = 0;
    timers = new Map();
    nextTimer = 0;
    armed = [];
    ended = [];
    grant = { route: 'display-media', id: 1, expiresInMs: 10_000 };
    asked = [];
    tracks = [];
    zoom = 1;
    collapsed = false;
    pageGone = false;
    captured = [];

    snapshots = new PageSnapshots({
        capture: async (key) => {
            captured.push(key);

            return PNG;
        },
        shrink: async () => new Blob(['webp']),
        createUrl: () => 'blob:1',
        revokeUrl: () => undefined,
        setTimer: fakeTimers.set,
        clearTimer: fakeTimers.clear,
        now: () => clock,
        drawn: async () => undefined
    });

    // The layer looks again whenever a recording holds a page or lets it go.
    snapshots.subscribeHolds(layerPass);
});

async function hiddenAtZoom(value: number): Promise<void> {
    zoom = value;
    layerPass();
    await settleAll();
    tick(300);
    await settleAll();
    layerPass();
    expect(snapshots.of(KEY).far).toBe(true);
}

const settings = { fps: 60, scale: 'screen' } as const;
const aim = { kind: 'node', viewId: 'canvas', nodeId: 'web' } as const;

describe('recording a browser node', () => {
    test('from a page hidden at 23% zoom makes it live first and asks the guest at its size at 100%, at twice the cadence', async () => {
        await hiddenAtZoom(0.23);
        const source = await openerFor(aim, settings, env())(new AbortController().signal);
        expect(armed).toEqual([{ kind: 'guest', webContentsId: 42 }]);
        expect(snapshots.of(KEY).far).toBe(false);
        expect(source).toMatchObject({ cssWidth: 960, cssHeight: 540, pointerInFrames: true });
        expect(asked).toEqual([
            { audio: false, video: { width: { ideal: 1920, max: 1920 }, height: { ideal: 1080, max: 1080 }, frameRate: { ideal: 120, max: 120 } } }
        ]);

        zoom = 1;
        const near = await openerFor(aim, settings, env())(new AbortController().signal);
        expect({ width: near.cssWidth, height: near.cssHeight }).toEqual({ width: source.cssWidth, height: source.cssHeight });
        expect(asked[1]).toEqual(asked[0]);

        near.close();

        zoom = 0.23;
        source.close();
        source.close();
        expect(tracks[0]!.stopped).toBe(true);
        // Each source ends the grant it opened, though both are of one page.
        expect(ended).toEqual([2, 1]);

        // Let go, the page is back under the distance rule and goes again.
        await settleAll();
        tick(300);
        await settleAll();
        layerPass();
        expect(snapshots.of(KEY).far).toBe(true);
    });

    test('that the shell refuses gives the page back to the distance rule', async () => {
        await hiddenAtZoom(0.23);
        grant = null;
        await expect(openerFor(aim, settings, env())(new AbortController().signal)).rejects.toThrow('capture-refused');
        expect(ended).toEqual([]);
        expect(snapshots.recording(KEY, 'canvas', false)).toBe(false);
        expect(tracks).toEqual([]);
    });

    test('of a page that is folded fails after the deadline instead of waiting for good', async () => {
        collapsed = true;
        layerPass();
        const start = openerFor(aim, settings, env())(new AbortController().signal);
        let failure: unknown = null;

        start.catch((error: unknown) => {
            failure = error;
        });

        tick(1500);
        await settleAll();
        expect(String(failure)).toContain('page-not-drawn');
        expect(armed).toEqual([]);
        expect(snapshots.recording(KEY, 'canvas', false)).toBe(false);
    });

    test('ends with a reason once the node is folded, and the recorder hears it before the track ends', async () => {
        layerPass();
        const source = await openerFor(aim, settings, env())(new AbortController().signal);
        const heard: Array<[SourceEndReason, boolean]> = [];
        source.onEnded?.((reason) => heard.push([reason, tracks[0]!.stopped]));
        collapsed = true;
        layerPass();
        tick(GONE_GRACE_MS - 1);
        expect(heard).toEqual([]);

        tick(1);
        expect(heard).toEqual([['hidden', false]]);
        expect(tracks[0]!.stopped).toBe(true);

        source.close();
    });

    test('ends as gone when its page closes, and a fold that comes back within the grace ends nothing', async () => {
        layerPass();
        const source = await openerFor(aim, settings, env())(new AbortController().signal);
        const heard: SourceEndReason[] = [];
        source.onEnded?.((reason) => heard.push(reason));
        collapsed = true;
        layerPass();
        tick(100);
        collapsed = false;
        layerPass();
        tick(GONE_GRACE_MS);
        expect(heard).toEqual([]);

        pageGone = true;
        layerPass();
        tick(GONE_GRACE_MS);
        expect(heard).toEqual(['gone']);

        source.close();
    });

    test('ends as gone when Chromium ends the track itself', async () => {
        layerPass();
        const source = await openerFor(aim, settings, env())(new AbortController().signal);
        const heard: SourceEndReason[] = [];
        source.onEnded?.((reason) => heard.push(reason));
        tracks[0]!.dispatchEvent(new Event('ended'));
        expect(heard).toEqual(['gone']);

        source.close();
    });

    test('stopped while it starts never opens a stream', async () => {
        await hiddenAtZoom(0.23);
        const stop = new AbortController();
        const start = openerFor(aim, settings, env())(stop.signal);
        stop.abort(new Error('stopped'));
        await expect(start).rejects.toThrow();
        expect(asked).toEqual([]);
        expect(snapshots.recording(KEY, 'canvas', false)).toBe(false);
    });
});

describe('recording the window', () => {
    test('asks for the window at its size and holds every page in sight live while it runs', async () => {
        const source = await openerFor({ kind: 'window' }, settings, env())(new AbortController().signal);
        expect(armed).toEqual([{ kind: 'window' }]);
        expect(asked[0]).toMatchObject({ video: { width: { max: 2880 }, height: { max: 1800 }, frameRate: { max: 120 } } });
        expect(snapshots.recording(KEY, 'any view', true)).toBe(true);

        source.close();
        expect(snapshots.recording(KEY, 'any view', true)).toBe(false);
        expect(ended).toEqual([1]);
    });

    test('in a window macOS does not draw goes on after the deadline instead of waiting for a frame for good', async () => {
        const stalled = { ...env(), drawn: () => new Promise<void>(() => undefined) };
        let source: Awaited<ReturnType<ReturnType<typeof openerFor>>> | null = null;

        void openerFor(
            { kind: 'window' },
            settings,
            stalled
        )(new AbortController().signal).then((opened) => {
            source = opened;
        });

        await settleAll();
        expect(armed).toEqual([]);

        tick(DRAWN_DEADLINE_MS);
        await settleAll();
        expect(armed).toEqual([{ kind: 'window' }]);
        expect(source).not.toBeNull();

        source!.close();
    });
});

describe('recording a part of the window', () => {
    /* The window's own stream cut to an element, with what the cut was asked for. */
    function cutEnv(): SourceEnv {
        const base = env();
        const element = { parentElement: null, isConnected: true, getBoundingClientRect: () => ({ width: 0, height: 0 }) } as unknown as HTMLElement;

        return {
            ...base,
            element: () => element,
            world: {
                ...base.world,
                cells: () => [...base.world.cells(), { viewId: 'src/main.ts', box: { x: 0, y: 0, width: 600, height: 400 } }],
                canvas: (viewId) => {
                    const canvas = base.world.canvas(viewId)!;
                    const note = { id: 'note', kind: 'note', title: 'Note', x: 20, y: 20, w: 320, h: 240 } as CanvasNode;

                    return { ...canvas, nodes: { note }, order: ['note'] };
                },
                view: (viewId) => (viewId === 'src/main.ts' ? undefined : base.world.view(viewId)),
                looseLabel: (viewId) => (viewId === 'src/main.ts' ? 'main.ts' : null)
            },
            stream: { ...base.stream, cropTarget: { fromElement: async () => 'crop' } }
        };
    }

    test('sizes a node as laid out at any zoom, for the video and for the frames it asks', async () => {
        const { getComputedStyle: before } = globalThis;
        globalThis.getComputedStyle = (() => ({ transform: 'none', isolation: 'isolate' })) as unknown as typeof before;

        try {
            const sizes: unknown[] = [];

            for (const at of [0.5, 1]) {
                zoom = at;
                const source = await openerFor({ kind: 'node', viewId: 'canvas', nodeId: 'note' }, settings, cutEnv())(new AbortController().signal);
                sizes.push({ width: source.cssWidth, height: source.cssHeight, asked: tracks.at(-1)!.constraints });
                source.close();
            }

            expect(sizes[0]).toEqual(sizes[1]);
            expect(sizes[1]).toMatchObject({ width: 320, height: 240, asked: { width: { max: 640 }, height: { max: 480 } } });
        } finally {
            globalThis.getComputedStyle = before;
        }
    });

    test('goes on for a loose tab, which is no view of the project', async () => {
        const source = await openerFor({ kind: 'view', viewId: 'src/main.ts' }, settings, cutEnv())(new AbortController().signal);
        const heard: SourceEndReason[] = [];
        source.onEnded?.((reason) => heard.push(reason));
        tick(GONE_GRACE_MS * 2);
        expect(heard).toEqual([]);

        source.close();
    });
});

describe('a screenshot', () => {
    test('of a browser node is of its page, and of the window is the window', async () => {
        layerPass();
        expect(await screenshotOf(aim, env())).toBe(PNG);
        expect(captured).toEqual([KEY]);
        expect(await screenshotOf({ kind: 'window' }, env())).toBe(PNG);
    });

    test('of a node takes its rectangle in whole pixels, grown outward but not for the camera noise', () => {
        // A note of 320 by 240 at zoom 1, as Ruimte Dev measured it on December 17, 2026.
        expect(wholePixels({ x: 82, y: 236.0001220703125, width: 320, height: 240 })).toEqual({ x: 82, y: 236, width: 320, height: 240 });
        // The same note at 23%: a real fraction still grows outward.
        expect(wholePixels({ x: 561.08, y: 400.32, width: 73.6, height: 55.2 })).toEqual({ x: 561, y: 400, width: 74, height: 56 });
    });
});
