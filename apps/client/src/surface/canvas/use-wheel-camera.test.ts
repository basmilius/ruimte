import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { createStore, type StoreApi } from 'zustand';
import { createCameraSlice, type CameraSlice } from '@/canvas-model/camera-slice';
import type { Point } from '@/canvas-model/math';
import type { FrameClock } from '@/surface/canvas/pan-batch';
import { createWheelCamera, type WheelCamera, type WheelInput } from '@/surface/canvas/use-wheel-camera';
import { NOTCH_FACTOR, wheelZoomOf } from '@/surface/canvas/wheel-zoom';

const WHEEL: WheelInput = { deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, metaKey: false, timeStamp: 0 };

function createManualFrames(): { clock: FrameClock; tick: () => void; pending: () => number } {
    const waiting = new Map<number, () => void>();
    let next = 1;

    return {
        clock: {
            request(callback) {
                waiting.set(next, callback);

                return next++;
            },
            cancel(handle) {
                waiting.delete(handle);
            }
        },
        tick() {
            const callbacks = [...waiting.values()];
            waiting.clear();

            for (const callback of callbacks) {
                callback();
            }
        },
        pending: () => waiting.size
    };
}

function makeCameraStore(): { store: StoreApi<CameraSlice>; zoomCalls: Array<{ factor: number; anchor: Point }> } {
    const zoomCalls: Array<{ factor: number; anchor: Point }> = [];
    const store = createStore<CameraSlice>((set, get) => {
        const slice = createCameraSlice(set, get, { boundsOfAll: () => null, boundsOfSelection: () => null });

        return {
            ...slice,
            zoomAt(factor, anchor) {
                zoomCalls.push({ factor, anchor });
                slice.zoomAt(factor, anchor);
            }
        };
    });

    return { store, zoomCalls };
}

let frames: ReturnType<typeof createManualFrames>;
let store: StoreApi<CameraSlice>;
let zoomCalls: Array<{ factor: number; anchor: Point }>;
let camera: WheelCamera<WheelInput>;

beforeEach(() => {
    jest.useFakeTimers();
    frames = createManualFrames();
    ({ store, zoomCalls } = makeCameraStore());
    store.getState().setCamera({ x: 0, y: 0, zoom: 1 });
    camera = createWheelCamera(store, () => ({}), frames.clock);
});

afterEach(() => {
    camera.dispose();
    jest.useRealTimers();
});

describe('createWheelCamera', () => {
    test('does not read the pointer rect on pure pan wheel events or when zoom is locked', () => {
        let reads = 0;
        const at = (): Point => {
            reads++;

            return { x: 100, y: 100 };
        };

        camera.wheel({ ...WHEEL, deltaX: 12, deltaY: 24 }, at);
        camera.wheel({ ...WHEEL, deltaX: 4, deltaY: -8 }, at);
        frames.tick();

        expect(reads).toBe(0);
        expect(store.getState().camera).toEqual({ x: -16, y: -16, zoom: 1 });

        const locked = createWheelCamera(store, () => ({ locks: () => ({ pan: false, zoom: true }) }), frames.clock);
        locked.wheel({ ...WHEEL, deltaY: -10, ctrlKey: true }, at);
        locked.dispose();

        expect(reads).toBe(0);
    });

    test('coalesces multiple pinch events within one frame into a single zoomAt call', () => {
        const first = { ...WHEEL, deltaY: -5, ctrlKey: true };
        const second = { ...WHEEL, deltaY: -10, ctrlKey: true };
        const third = { ...WHEEL, deltaY: -5, ctrlKey: true };

        camera.wheel(first, () => ({ x: 100, y: 100 }));
        camera.wheel(second, () => ({ x: 120, y: 120 }));
        camera.wheel(third, () => ({ x: 150, y: 150 }));

        expect(zoomCalls).toHaveLength(0);
        expect(frames.pending()).toBe(1);

        frames.tick();

        const expectedFactor = wheelZoomOf(first).factor * wheelZoomOf(second).factor * wheelZoomOf(third).factor;

        expect(zoomCalls).toHaveLength(1);
        expect(zoomCalls[0]!.factor).toBeCloseTo(expectedFactor, 10);
        expect(zoomCalls[0]!.anchor).toEqual({ x: 150, y: 150 });
        expect(store.getState().camera.zoom).toBeCloseTo(expectedFactor, 10);

        jest.advanceTimersByTime(200);

        expect(store.getState().camera.zoom).toBe(1.22);
    });

    test('flushes a pending pinch before a pan, a notch zoom or dispose', () => {
        const pinch = { ...WHEEL, deltaY: -10, ctrlKey: true };
        const pinchFactor = wheelZoomOf(pinch).factor;

        // Pending pinch flushes before a pan arrives.
        camera.wheel(pinch, () => ({ x: 0, y: 0 }));
        camera.wheel({ ...WHEEL, deltaX: 20, deltaY: 10 }, () => ({ x: 0, y: 0 }));

        expect(zoomCalls).toHaveLength(1);
        expect(store.getState().camera.zoom).toBeCloseTo(pinchFactor, 10);

        frames.tick();
        expect(store.getState().camera.x).toBe(-20);
        expect(store.getState().camera.y).toBe(-10);

        // Pending pinch flushes before a notch glide starts.
        store.getState().setCamera({ x: 0, y: 0, zoom: 1 });
        zoomCalls.length = 0;

        camera.wheel(pinch, () => ({ x: 0, y: 0 }));
        camera.wheel({ ...WHEEL, deltaY: -100, ctrlKey: true }, () => ({ x: 0, y: 0 }));

        expect(zoomCalls).toHaveLength(1);

        for (let i = 0; i < 40 && frames.pending() > 0; i++) {
            frames.tick();
        }

        expect(store.getState().camera.zoom).toBeCloseTo(Math.round(pinchFactor * NOTCH_FACTOR * 100) / 100, 10);

        // Pending pinch flushes on dispose and leaves no settle timer behind.
        store.getState().setCamera({ x: 0, y: 0, zoom: 1 });
        zoomCalls.length = 0;

        camera.wheel(pinch, () => ({ x: 0, y: 0 }));
        camera.dispose();

        expect(zoomCalls).toHaveLength(1);
        const zoomAtDispose = store.getState().camera.zoom;

        jest.advanceTimersByTime(500);

        expect(store.getState().camera.zoom).toBe(zoomAtDispose);
    });
});
