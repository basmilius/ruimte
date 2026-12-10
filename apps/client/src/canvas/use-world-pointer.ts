import { useCallback, useSyncExternalStore, type RefObject } from 'react';
import type { Point } from '@/canvas-model/math';
import { subscribeWorldPointer, worldPointerSnapshot } from '@/canvas/pointer';
import { useCanvasStore } from '@/state/canvas';

function noSnapshot(): Point | null {
    return null;
}

/* Where the pointer is on the canvas in world units, once per frame, or null while it is elsewhere or disabled. */
export function useWorldPointer(rootRef: RefObject<HTMLDivElement | null>, enabled = true): Point | null {
    const canvasStore = useCanvasStore();

    // Kept by hand: useSyncExternalStore re-subscribes when the callback reference changes.
    const subscribe = useCallback(
        (listener: () => void) => {
            const el = rootRef.current;

            if (el === null) {
                return () => undefined;
            }

            return subscribeWorldPointer(canvasStore, el, listener);
        },
        [canvasStore, rootRef]
    );

    const getSnapshot = useCallback(() => worldPointerSnapshot(canvasStore), [canvasStore]);

    /* A consumer that is off still listens, and only reads nothing: the store hears the pointer leave during a
       gesture and has where it is once the gesture ends, with no render in between. */
    return useSyncExternalStore(subscribe, enabled ? getSnapshot : noSnapshot, noSnapshot);
}
