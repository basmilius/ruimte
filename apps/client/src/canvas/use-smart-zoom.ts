import { isInFloatingLayer } from '@adecore/ui';
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import type { StoreApi } from 'zustand';
import type { Camera, Rect } from '@/canvas-model/math';
import { smartZoom, type SmartZoomStay } from '@/canvas/smart-zoom';
import { desktop } from '@/desktop/bridge';
import { maximizedNodeOf, type CanvasState } from '@/state/canvas';
import { derivedCardOf } from '@/surface/canvas/node-body';

interface Tapped {
    rect: Rect;
    /* Null for a card beside a node, which is no place the camera's history can name. */
    nodeId: string | null;
}

/*
 * The element of this canvas under a point. A browser page is parked in a layer over the canvas, so the one it
 * covers counts; a menu, a dialog or a toolbar over the canvas is not the canvas.
 */
function elementAt(root: HTMLElement, x: number, y: number): Element | null {
    const [top, ...below] = document.elementsFromPoint(x, y);

    if (top === undefined || isInFloatingLayer(top)) {
        return null;
    }

    if (root.contains(top)) {
        return top;
    }

    return top.tagName === 'WEBVIEW' ? (below.find((element) => root.contains(element)) ?? null) : null;
}

function tappedAt(state: CanvasState, element: Element): Tapped | null {
    const card = state.derivedCards[derivedCardOf(element) ?? ''];

    if (card !== undefined) {
        return { rect: card.rect, nodeId: null };
    }

    const nodeId = element.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId;
    const node = nodeId === undefined ? undefined : state.nodes[nodeId];

    return node === undefined ? null : { rect: node, nodeId: node.id };
}

/* A double-tap with two fingers on the trackpad zooms to what is under it, and back (`smart-zoom.ts`). */
export function useSmartZoom(rootRef: RefObject<HTMLElement | null>, store: StoreApi<CanvasState>, glideTo: (camera: Camera) => void): void {
    const glide = useRef(glideTo);

    useLayoutEffect(() => {
        glide.current = glideTo;
    });

    useEffect(() => {
        let stay: SmartZoomStay | null = null;

        return desktop()?.trackpad?.onSmartZoom(({ x, y }) => {
            const root = rootRef.current;
            const element = root === null ? null : elementAt(root, x, y);
            const state = store.getState();

            if (element === null || state.gesturing || state.locks.pan || state.locks.zoom || maximizedNodeOf(state) !== null) {
                return;
            }

            const tapped = tappedAt(state, element);
            const next = smartZoom({ camera: state.camera, viewport: state.viewport, overview: state.overview() }, tapped?.rect ?? null, stay);

            if (next === null) {
                return;
            }

            stay = next.stay;
            state.noteGlide(next.to, tapped?.nodeId ?? null);

            if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                state.setCamera(next.to);
            } else {
                glide.current(next.to);
            }
        });
    }, [rootRef, store]);
}
