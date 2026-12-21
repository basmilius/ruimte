import type { CaptureRect, DesktopBridge } from '@ruimte/desktop-bridge';
import { EVERY_VIEW, pageSnapshots, type PageSnapshots } from '@/browser/page-snapshots';
import type { CaptureAim, OpenedSource, SourceOpener, SourcePointer } from '@/capture/types';
import { guestDrawn, webContentsIdOf } from '@/clients/browser/preview-guests';
import { browserRegistry } from '@/clients/browser/registry';
import { desktop } from '@/desktop/bridge';
import { cellElement, subscribeCells } from '@/layout/cell-rects';
import { maximizedNodeOf, subscribeCanvases } from '@/state/canvas';
import { currentEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { endpointKey } from '@/state/keys';
import { aimAtPoint, aimBox, aimRect, aimZoom, labelOf, liveWorld, type AimWorld, type Box } from './aim';
import { assemble, atMost, DRAWN_DEADLINE_MS, liveTimers, watchTarget, type TargetState, type Timers } from './opened';
import {
    cutTo,
    liveStreamDeps,
    openTargetStream,
    pointerInFramesOf,
    stopStream,
    throwIfAborted,
    type StreamDeps,
    type StreamSettings,
    type TargetStream
} from './stream';

/*
 * The one way the rest of the client reaches a source: what to capture for an aim the
 * picker gave. The window is a stream of this window; a view is that stream cut to its cell; a node is
 * its page when it is a browser with one here, sharp at any zoom, and otherwise the window cut to the
 * node as drawn.
 */

export { aimAtPoint, aimRect, labelOf };

type Pages = Pick<PageSnapshots, 'live' | 'sizeOf' | 'hasPage' | 'subscribeDrawn' | 'holdView' | 'photograph'>;

/* Everything a source reads of the window, so a test opens one against fakes. */
export interface SourceEnv {
    bridge: Pick<DesktopBridge, 'armCapture' | 'endCapture' | 'onCapturePointer' | 'captureWindow'> | null;
    stream: StreamDeps;
    world: AimWorld;
    pages: Pages;
    timers: Timers;

    /* The key of a node's page in the browser registry, when this window holds one. */
    pageKey(nodeId: string): string | null;

    webContentsId(key: string): number | null;

    /* The element a view's or a node's frames are cut from. */
    element(aim: Exclude<CaptureAim, { kind: 'window' }>): HTMLElement | null;

    /* Resolves once the window drew the pages a hold just brought back. */
    drawn(): Promise<void>;

    /* Each fires when the layout, a cell or a canvas changes. */
    layoutChanges: Array<(listener: () => void) => () => void>;
}

/* The window as it is, with this window's bridge or one standing in for it. */
export function liveSourceEnv(bridge: SourceEnv['bridge'] = desktop()): SourceEnv {
    return {
        bridge,
        stream: liveStreamDeps(bridge),
        world: liveWorld,
        pages: pageSnapshots,
        timers: liveTimers,
        pageKey: (nodeId) => {
            const key = endpointKey(currentEndpointId(), nodeId);

            return browserRegistry.has(key) ? key : null;
        },
        webContentsId: (key) => {
            const element = browserRegistry.get(key);

            return element === undefined ? null : webContentsIdOf(element);
        },
        element: (aim) => {
            const cell = cellElement(aim.viewId);

            if (cell === null || aim.kind === 'view') {
                return cell;
            }

            return cell.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(aim.nodeId)}"]`);
        },
        drawn: guestDrawn,
        layoutChanges: [subscribeCanvases, subscribeCells, (listener) => useDocument.subscribe(listener)]
    };
}

function guestPointer(env: SourceEnv, webContentsId: number) {
    const subscribe = env.bridge?.onCapturePointer;

    if (subscribe === undefined) {
        return undefined;
    }

    return (listener: (pointer: SourcePointer) => void): (() => void) =>
        subscribe((sample) => {
            if (sample.webContentsId === webContentsId) {
                listener(sample.inside ? { inside: true, x: sample.x, y: sample.y, cursor: sample.cursor, pressed: sample.pressed } : { inside: false });
            }
        });
}

/* A node on a canvas, or a view, as far as it still stands where it was aimed at. */
function aimState(aim: Exclude<CaptureAim, { kind: 'window' }>, env: SourceEnv): TargetState {
    if (env.world.view(aim.viewId) === undefined && env.world.looseLabel(aim.viewId) === null) {
        return 'gone';
    }

    if (aim.kind === 'node') {
        const canvas = env.world.canvas(aim.viewId);

        if (canvas !== null && canvas.nodes[aim.nodeId] === undefined) {
            return 'gone';
        }

        if (canvas === null) {
            return 'hidden';
        }

        const maximized = maximizedNodeOf(canvas);

        if (maximized !== null && maximized !== aim.nodeId) {
            return 'hidden';
        }
    }

    if (aimBox(aim, env.world) === null) {
        return 'hidden';
    }

    const element = env.element(aim);

    return element === null || !element.isConnected ? 'hidden' : 'present';
}

/*
 * A browser node's own page: the shell records the guest itself, so canvas zoom, the nodes on top of
 * it and the holes it cuts never show. The page is held live and drawn before the shell is asked.
 */
async function openPage(key: string, settings: StreamSettings, env: SourceEnv, signal: AbortSignal): Promise<OpenedSource> {
    const letGo = await env.pages.live(key, signal);
    try {
        const size = env.pages.sizeOf(key);
        const webContentsId = env.webContentsId(key);

        if (size === null || webContentsId === null) {
            throw new Error('page-gone');
        }

        const { stream, endGrant } = await openTargetStream({ kind: 'guest', webContentsId }, size.width, size.height, settings, env.stream, signal);
        const pointer = guestPointer(env, webContentsId);

        return assemble({
            stream,
            cssWidth: size.width,
            cssHeight: size.height,
            pointerInFrames: pointerInFramesOf(stream),
            ...(pointer === undefined ? {} : { onPointer: pointer }),
            release: () => {
                endGrant();
                letGo();
            },
            watch: (end) =>
                watchTarget(
                    () => (!env.pages.hasPage(key) ? 'gone' : env.pages.sizeOf(key) === null ? 'hidden' : 'present'),
                    [(listener) => env.pages.subscribeDrawn(listener)],
                    end,
                    env.timers
                )
        });
    } catch (error) {
        letGo();

        throw error;
    }
}

/*
 * Whether an ancestor of the element is transformed. Element Capture gives no frames at all of such an
 * element, measured in Ruimte Dev on Electron 45.5 (December 17, 2026): every node on a canvas stands
 * under the camera's transform, even at zoom 1, and gave none, while the same node with the transform
 * taken off did. Such a node is cut to its rectangle instead, so what lies over it shows.
 */
function underTransform(element: HTMLElement): boolean {
    for (let at = element.parentElement; at !== null; at = at.parentElement) {
        if (getComputedStyle(at).transform !== 'none') {
            return true;
        }
    }

    return false;
}

/* This window, cut to an element when the aim is a view or a node, with the pages in sight of it held live. */
async function openWindow(aim: CaptureAim, settings: StreamSettings, env: SourceEnv, signal: AbortSignal): Promise<OpenedSource> {
    const letGo = env.pages.holdView(aim.kind === 'window' ? EVERY_VIEW : aim.viewId);
    let restoreIsolation = (): void => {};
    let opened: TargetStream | null = null;

    try {
        await atMost(env.drawn(), DRAWN_DEADLINE_MS, env.timers);
        throwIfAborted(signal);
        const whole = env.world.windowSize();
        let cut: { element: HTMLElement; width: number; height: number } | null = null;

        if (aim.kind !== 'window') {
            const element = env.element(aim);
            const box = aimBox(aim, env.world);

            if (element === null || box === null) {
                throw new Error('capture-target-hidden');
            }

            // As laid out: the camera's zoom comes out of what is drawn, so the size of a video never depends on it.
            const zoom = aimZoom(aim, env.world);
            cut = { element, width: box.width / zoom, height: box.height / zoom };
        }

        opened = await openTargetStream({ kind: 'window' }, whole.width, whole.height, settings, env.stream, signal);
        const { stream, endGrant } = opened;
        let cssWidth = whole.width;
        let cssHeight = whole.height;

        if (cut !== null) {
            // A view is cut to its rectangle: the pages parked over its canvas live outside its element and Element Capture would leave them out.
            const restrict = aim.kind === 'node' && !underTransform(cut.element);

            // Element Capture gives no frames of an element that is no stacking context of its own.
            if (restrict && getComputedStyle(cut.element).isolation !== 'isolate') {
                const before = cut.element.style.isolation;
                cut.element.style.isolation = 'isolate';
                const element = cut.element;

                restoreIsolation = () => {
                    element.style.isolation = before;
                };
            }

            const drawn = cut.element.getBoundingClientRect();
            const mode = await cutTo(stream, cut.element, restrict ? 'restrict' : 'crop', cut.width, cut.height, settings, env.stream);
            // Element Capture frames the element whole, also the part past the edge of its cell.
            cssWidth = mode === 'restrict' ? drawn.width : cut.width;
            cssHeight = mode === 'restrict' ? drawn.height : cut.height;
            throwIfAborted(signal);
        }

        const restore = restoreIsolation;

        return assemble({
            stream,
            cssWidth,
            cssHeight,
            pointerInFrames: pointerInFramesOf(stream),
            release: () => {
                endGrant();
                restore();
                letGo();
            },
            ...(aim.kind === 'window' ? {} : { watch: (end) => watchTarget(() => aimState(aim, env), env.layoutChanges, end, env.timers) })
        });
    } catch (error) {
        if (opened !== null) {
            stopStream(opened.stream);
            opened.endGrant();
        }

        restoreIsolation();
        letGo();

        throw error;
    }
}

/*
 * The opener the recorder calls once it reserved the session. `settings` gives the cadence and the
 * scale the stream is asked at.
 */
export function openerFor(aim: CaptureAim, settings: StreamSettings, env: SourceEnv = liveSourceEnv()): SourceOpener {
    return async (signal) => {
        throwIfAborted(signal);

        if (aim.kind === 'node') {
            const node = env.world.canvas(aim.viewId)?.nodes[aim.nodeId];
            const key = node?.kind === 'browser' ? env.pageKey(aim.nodeId) : null;

            if (key !== null) {
                return await openPage(key, settings, env, signal);
            }
        }

        return await openWindow(aim, settings, env, signal);
    };
}

// A node's rectangle comes out of the camera's arithmetic a hair off whole pixels (236.0001); that is no edge to keep.
const PIXEL_NOISE = 0.01;

/* The rectangle in whole CSS pixels, grown outward so no edge of the aim is lost. */
export function wholePixels(box: Box): CaptureRect {
    const x = Math.floor(box.x + PIXEL_NOISE);
    const y = Math.floor(box.y + PIXEL_NOISE);

    return { x, y, width: Math.ceil(box.x + box.width - PIXEL_NOISE) - x, height: Math.ceil(box.y + box.height - PIXEL_NOISE) - y };
}

/*
 * A png of an aim. A browser node's page is captured itself, drawn for the moment if it is past the
 * render distance; anything else is the window as drawn, or a rectangle of it.
 */
export async function screenshotOf(aim: CaptureAim, env: SourceEnv = liveSourceEnv()): Promise<Uint8Array> {
    let png: Uint8Array | null = null;

    if (aim.kind === 'node' && env.world.canvas(aim.viewId)?.nodes[aim.nodeId]?.kind === 'browser') {
        const key = env.pageKey(aim.nodeId);

        if (key !== null) {
            png = await env.pages.photograph(key);

            if (png === null) {
                throw new Error('screenshot-failed');
            }

            return png;
        }
    }

    const capture = env.bridge?.captureWindow;

    if (capture === undefined) {
        throw new Error('screenshot-unsupported');
    }

    if (aim.kind === 'window') {
        png = await capture();
    } else {
        const box = aimBox(aim, env.world);

        if (box === null) {
            throw new Error('capture-target-hidden');
        }

        png = await capture(wholePixels(box));
    }

    if (png === null) {
        throw new Error('screenshot-failed');
    }

    return png;
}
