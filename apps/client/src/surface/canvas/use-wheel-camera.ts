import { isApplePlatform, isModHeld, useCameraWheel, type CameraWheelOptions, type PanZoomCamera } from '@adecore/ui';
import { useEffect, type RefObject } from 'react';
import type { StoreApi } from 'zustand';
import type { CameraSlice } from '@/canvas-model/camera-slice';
import { ZOOM_MAX, ZOOM_MIN } from '@/canvas-model/math';

/* The camera of a canvas, a drawing, a diagram or a design board, as the wheel moves it. */
export function wheelCameraOf(store: StoreApi<CameraSlice>): PanZoomCamera {
    return {
        minZoom: ZOOM_MIN,
        maxZoom: ZOOM_MAX,
        zoom: () => store.getState().camera.zoom,
        panBy: (dx, dy) => store.getState().panBy(dx, dy),
        zoomTo: (zoom, at) => store.getState().zoomTo(zoom, at)
    };
}

/* Outside the surface (sidebar, dock) a pinch must not zoom the page either. The surface stops its own from getting here. */
function swallowPinch(e: WheelEvent): void {
    if (e.ctrlKey || isModHeld(e, isApplePlatform())) {
        e.preventDefault();
    }
}

function swallowGesture(e: Event): void {
    e.preventDefault();
}

export function useWheelCamera(rootRef: RefObject<HTMLElement | null>, store: StoreApi<CameraSlice>, options?: CameraWheelOptions): () => void {
    const flush = useCameraWheel(rootRef, wheelCameraOf(store), options);

    useEffect(() => {
        document.addEventListener('wheel', swallowPinch, { passive: false });
        document.addEventListener('gesturestart', swallowGesture);
        document.addEventListener('gesturechange', swallowGesture);

        return () => {
            document.removeEventListener('wheel', swallowPinch);
            document.removeEventListener('gesturestart', swallowGesture);
            document.removeEventListener('gesturechange', swallowGesture);
        };
    }, []);

    return flush;
}
