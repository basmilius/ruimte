import { useEffect, useState } from 'react';
import { intersects, isMeasured, visibleRect } from '@/canvas-model/math';
import { rendersAtZoom } from '@/canvas-model/render-distance';
import { maximizedNodeOf, useCanvasCamera, type CanvasState } from '@/state/canvas';
import { selectedIds } from '@/state/selection';
import { useSettings } from '@/state/settings';

/* How long a node stays live after leaving the viewport; a pan across it never thrashes. */
const OFFSCREEN_GRACE_MS = 10_000;

/*
 * Whether the camera is close enough for costly bodies to draw live, by the render distance this
 * client chose; below it a body shows its plate. One boolean per canvas, so a node renders when the
 * camera crosses the line and not on every frame of a zoom.
 */
export function useRenderZoom(): boolean {
    const distance = useSettings((s) => s.canvasRenderDistance);
    return useCanvasCamera((s) => !waitsForCamera(s) && rendersAtZoom(distance, s.camera.zoom));
}

// Only a canvas that never had a size waits: a hidden one was measured before and keeps its camera.
function waitsForCamera(s: CanvasState): boolean {
    return !s.viewportHidden && (!isMeasured(s.viewport) || s.pendingCamera !== null);
}

/* Holds a live surface across brief pans or zooms, so it does not repeatedly rebuild. */
export function useHeldWhileVisible(visible: boolean): boolean {
    const [held, setHeld] = useState(visible);
    // Re-arming the hold is derived while rendering: an effect would cost an extra render each time.
    if (visible && !held) {
        setHeld(true);
    }
    useEffect(() => {
        if (visible || !held) {
            return;
        }
        const timer = window.setTimeout(() => setHeld(false), OFFSCREEN_GRACE_MS);
        return () => window.clearTimeout(timer);
    }, [visible, held]);
    return visible || held;
}

/* Kinds whose frame holds nothing that lives without it: a file's editor already lets go of its document off screen, and an artifact or a routine is read again from the machine. */
const DRAWN_WHEN_NEAR: ReadonlySet<string> = new Set(['note', 'file', 'artifact', 'routine']);

/*
 * The nodes left out of the page for now: a node of a kind in `DRAWN_WHEN_NEAR` further than a
 * viewport past every edge, which a pan never shows before it is drawn again. A node anyone acts on
 * stays, and so does every live kind, whose session, screen or page would go with it. As one string,
 * so the canvas renders when the set changes and not on every frame of the camera.
 */
export function farNodeKey(s: CanvasState): string {
    if (maximizedNodeOf(s) !== null || (!s.viewportHidden && !isMeasured(s.viewport))) {
        return '';
    }
    // A hidden canvas has nothing near: drawing it all would only wake what nobody can see.
    const near = s.viewportHidden ? null : visibleRect(s.camera, s.viewport, Math.max(s.viewport.w, s.viewport.h));
    const selected = selectedIds(s.selection);
    const far: string[] = [];
    for (const node of Object.values(s.nodes)) {
        if (DRAWN_WHEN_NEAR.has(node.kind) && (near === null || !intersects(node, near)) && !selected.has(node.id) && !actedOn(s, node.id)) {
            far.push(node.id);
        }
    }
    return far.join('\n');
}

function actedOn(s: CanvasState, id: string): boolean {
    return s.bodyFocusId === id || s.resizing === id || s.navigationId === id || s.linkDraft?.from === id || s.linkDraft?.over === id;
}
