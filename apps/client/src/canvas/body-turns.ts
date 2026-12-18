import { useEffect, useState } from 'react';
import type { StoreApi } from 'zustand';
import { isMeasured, visibleRect } from '@/canvas-model/math';
import type { CanvasState } from '@/state/canvas';

/*
 * A canvas that opens draws its frames at once and fills their bodies a few per frame, nearest the middle of the
 * screen first. An editor, a terminal or a chat that mounts costs tens of milliseconds, and all of them in one
 * commit held the window for a third of a second and more.
 */
const BODIES_PER_FRAME = 4;

interface Waiting {
    readonly store: StoreApi<CanvasState>;
    readonly id: string;
    readonly grant: () => void;
}

const waiting = new Set<Waiting>();

let frame: number | null = null;

/* How far a node lies from the middle of what its canvas shows; one the camera cannot place yet goes last. */
function distanceOf({ store, id }: Waiting): number {
    const state = store.getState();
    const node = state.nodes[id];

    if (node === undefined || !isMeasured(state.viewport)) {
        return Number.POSITIVE_INFINITY;
    }

    const view = visibleRect(state.camera, state.viewport);

    return Math.hypot(node.x + node.w / 2 - (view.x + view.w / 2), node.y + node.h / 2 - (view.y + view.h / 2));
}

function grantNext(): void {
    frame = null;
    const next = [...waiting].sort((left, right) => distanceOf(left) - distanceOf(right)).slice(0, BODIES_PER_FRAME);

    for (const entry of next) {
        waiting.delete(entry);
        entry.grant();
    }

    if (waiting.size > 0) {
        frame = requestAnimationFrame(grantNext);
    }
}

/* Whether this node's body may draw: from the frame it gets its turn on, for as long as the node stays mounted. */
export function useBodyTurn(store: StoreApi<CanvasState>, id: string, now: boolean): boolean {
    const [turn, setTurn] = useState(now);

    useEffect(() => {
        if (turn) {
            return;
        }

        const entry: Waiting = { store, id, grant: () => setTurn(true) };
        waiting.add(entry);
        frame ??= requestAnimationFrame(grantNext);

        return () => {
            waiting.delete(entry);

            // Nothing left to wait for: a frame asked for now would only find an empty queue, or never come in a window that closed.
            if (waiting.size === 0 && frame !== null) {
                cancelAnimationFrame(frame);
                frame = null;
            }
        };
    }, [store, id, turn]);

    return turn || now;
}
