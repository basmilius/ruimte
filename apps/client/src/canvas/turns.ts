import { useEffect, useState } from 'react';
import type { StoreApi } from 'zustand';
import { isMeasured, visibleRect } from '@/canvas-model/math';
import type { CanvasState } from '@/state/canvas';

/*
 * A canvas that opens puts a plain sheet where each node goes, then draws the nodes and fills their bodies a few
 * per frame, nearest the middle of the screen first. A node costs about a millisecond, and an editor, a terminal or
 * a chat that mounts tens of them; all in one commit they held the window for a third of a second and more.
 */
const NODES_PER_FRAME = 12;
const BODIES_PER_FRAME = 4;

/* Up to this many nodes a canvas opens in one go, which takes no longer than a few frames. */
export const NODES_AT_ONCE = 40;

interface Waiting {
    readonly store: StoreApi<CanvasState>;
    readonly id: string;
    readonly grant: () => void;
}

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

/*
 * A queue that lets `perFrame` of what waits in it go on each frame. Its `join` returns how to leave again. Between
 * two frames it lets go of the thread: a frame that ran late is followed by the next one at once, and what the
 * machine answered to the first bodies would wait until the last one is mounted.
 */
function createTurns(perFrame: number): { readonly join: (entry: Waiting) => () => void } {
    const waiting = new Set<Waiting>();

    let frame: number | null = null;
    let pause: ReturnType<typeof setTimeout> | null = null;

    const ask = (): void => {
        pause = null;
        frame = requestAnimationFrame(grantNext);
    };

    const grantNext = (): void => {
        frame = null;
        const next = [...waiting].sort((left, right) => distanceOf(left) - distanceOf(right)).slice(0, perFrame);

        for (const entry of next) {
            waiting.delete(entry);
            entry.grant();
        }

        if (waiting.size > 0) {
            pause = setTimeout(ask, 0);
        }
    };

    const join = (entry: Waiting): (() => void) => {
        waiting.add(entry);

        if (frame === null && pause === null) {
            ask();
        }

        return () => {
            waiting.delete(entry);

            // Nothing left to wait for: a frame asked for now would only find an empty queue, or never come in a window that closed.
            if (waiting.size > 0) {
                return;
            }

            if (frame !== null) {
                cancelAnimationFrame(frame);
                frame = null;
            }

            if (pause !== null) {
                clearTimeout(pause);
                pause = null;
            }
        };
    };

    return { join };
}

type Turns = ReturnType<typeof createTurns>;

const nodeTurns = createTurns(NODES_PER_FRAME);
const bodyTurns = createTurns(BODIES_PER_FRAME);

function useTurn(turns: Turns, store: StoreApi<CanvasState>, id: string, now: boolean): boolean {
    const [turn, setTurn] = useState(now);

    // Kept once had: what a person worked in does not go back to waiting when they leave it.
    if (now && !turn) {
        setTurn(true);
    }

    useEffect(() => {
        if (turn) {
            return;
        }

        return turns.join({ store, id, grant: () => setTurn(true) });
    }, [turns, store, id, turn]);

    return turn || now;
}

/* Whether this node may draw in place of its sheet: from the frame it gets its turn on, for as long as it stays mounted. */
export function useNodeTurn(store: StoreApi<CanvasState>, id: string, now: boolean): boolean {
    return useTurn(nodeTurns, store, id, now);
}

/* The same for the body of a node that is drawn. */
export function useBodyTurn(store: StoreApi<CanvasState>, id: string, now: boolean): boolean {
    return useTurn(bodyTurns, store, id, now);
}
