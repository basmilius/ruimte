import { useEffect, useRef, type RefObject } from 'react';
import type { StoreApi } from 'zustand';
import { createPinchBack, type PinchBack } from '@/canvas/pinch-back';
import { maximizedNodeOf, type CanvasState } from '@/state/canvas';
import { haptic } from '@/state/haptics';

const SPRING_MS = 180;

/* A pinch lasts no day; an animation that ran out would drop the node back under the fingers. */
const HELD_MS = 86_400_000;

/*
 * Draws a maximized node smaller around the middle of its cell. Only `scale` and `translate` move, on the
 * compositor, so nothing in the node is laid out again and a terminal keeps its size.
 */
function createFollower(root: () => HTMLElement | null, store: StoreApi<CanvasState>) {
    let running: Animation[] = [];
    let shown = 1;

    const stop = (): void => {
        for (const animation of running) {
            animation.finish();
        }

        running = [];
        shown = 1;
    };

    const animate = (nodeId: string, from: number, to: number, timing: KeyframeAnimationOptions): void => {
        stop();

        const { viewport, camera } = store.getState();
        const id = CSS.escape(nodeId);
        const frame = root()?.querySelector(`[data-node-id="${id}"]`);
        // A browser page is parked in a layer of the window, outside the camera, and has to move with its frame.
        const page = document.querySelector(`[data-page-node="${id}"]`);

        const keyframe = (scale: number, zoom: number): Keyframe => ({
            scale: String(scale),
            translate: `${((1 - scale) * viewport.w) / 2 / zoom}px ${((1 - scale) * viewport.h) / 2 / zoom}px`
        });

        for (const { element, zoom } of [
            { element: frame, zoom: camera.zoom },
            { element: page, zoom: 1 }
        ]) {
            if (element) {
                running.push(element.animate([keyframe(from, zoom), keyframe(to, zoom)], timing));
            }
        }
    };

    return {
        follow(nodeId: string, scale: number): void {
            if (scale === shown || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                return;
            }

            animate(nodeId, scale, scale, { duration: HELD_MS });
            shown = scale;
        },
        springBack(nodeId: string): void {
            if (shown === 1) {
                stop();
            } else {
                animate(nodeId, shown, 1, { duration: SPRING_MS, easing: 'ease-out' });
            }
        },
        stop
    };
}

/*
 * Pinching two fingers together on a maximized node brings it back to the canvas (`pinch-back.ts`). Answers
 * whether a wheel event belonged to such a pinch. Content marked `data-own-pinch` has a pinch of its own.
 */
export function usePinchBack(rootRef: RefObject<HTMLElement | null>, store: StoreApi<CanvasState>): (e: WheelEvent) => boolean {
    const pinchBack = useRef<PinchBack | null>(null);

    useEffect(() => {
        const follower = createFollower(() => rootRef.current, store);

        const current = createPinchBack({
            maximized: () => maximizedNodeOf(store.getState()),
            follow: follower.follow,
            springBack: follower.springBack,
            restore: (nodeId) => {
                follower.stop();
                haptic('level');
                store.getState().toggleMaximizedNode(nodeId);
            }
        });

        pinchBack.current = current;

        return () => {
            pinchBack.current = null;
            current.dispose();
            follower.stop();
        };
    }, [rootRef, store]);

    return (e) => pinchBack.current?.wheel(e, (e.target as Element).closest('[data-own-pinch]') !== null) === true;
}
