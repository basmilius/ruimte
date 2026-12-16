import { useLayoutEffect, type RefObject } from 'react';
import type { StoreApi } from 'zustand';
import type { CanvasState } from '@/state/canvas';

const ZOOM_VARIABLE = '--canvas-zoom';

/* A length that stays `pixels` on screen at every zoom, for what a person aims at inside the world. In CSS,
   so a zoom frame renders none of the texts and lines that use it. Only the layer of the lines and texts
   carries the zoom, so anything that uses this outside it stays at 100%. */
export function onScreen(pixels: number): string {
    return `calc(${pixels}px / var(${ZOOM_VARIABLE}, 1))`;
}

/* Keeps the zoom on the layer of the lines and texts for `onScreen`, written by hand as the world's
   transform is. Not on the world: a property every node inherits would have each zoom frame restyle all of them. */
export function useZoomVariable(layerRef: RefObject<HTMLElement | null>, store: StoreApi<CanvasState>): void {
    useLayoutEffect(() => {
        const write = (zoom: number): void => {
            layerRef.current?.style.setProperty(ZOOM_VARIABLE, String(zoom));
        };

        write(store.getState().camera.zoom);

        return store.subscribe((state, previous) => {
            if (state.camera.zoom !== previous.camera.zoom) {
                write(state.camera.zoom);
            }
        });
    }, [store, layerRef]);
}
