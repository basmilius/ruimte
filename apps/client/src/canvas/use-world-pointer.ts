import { useCallback, useSyncExternalStore, type RefObject } from 'react';
import type { Point } from '@/canvas-model/math';
import { subscribeWorldPointer, worldPointerSnapshot } from '@/canvas/pointer';
import { useCanvasStore } from '@/state/canvas';

function noSubscription(): () => void {
    return () => undefined;
}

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

    return useSyncExternalStore(enabled ? subscribe : noSubscription, enabled ? getSnapshot : noSnapshot, noSnapshot);
}
