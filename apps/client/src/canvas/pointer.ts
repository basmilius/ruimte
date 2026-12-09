import type { StoreApi } from 'zustand';
import { toWorld, type Point } from '@/canvas-model/math';
import type { CanvasState } from '@/state/canvas';

/* Kept beside the store and not in it, since every move of the pointer would wake whatever reads the canvas. */
const pointers = new WeakMap<StoreApi<CanvasState>, Point>();

/* Where the pointer is over a canvas, in screen units from its top left corner; null once it left. */
export function notePointer(store: StoreApi<CanvasState>, point: Point | null): void {
    if (point === null) {
        pointers.delete(store);
    } else {
        pointers.set(store, point);
    }
}

/* Read through the camera as it is now, so a pan or a zoom since the last move counts. */
export function pointerInWorld(store: StoreApi<CanvasState>): Point | null {
    const point = pointers.get(store);
    return point === undefined ? null : toWorld(store.getState().camera, point);
}

interface WorldPointerChannel {
    element: HTMLElement | null;
    listeners: Set<() => void>;
    snapshot: Point | null;
    pending: Point | null;
    frame: number | null;
    onMove: (event: PointerEvent) => void;
    onLeave: () => void;
}

const channels = new WeakMap<StoreApi<CanvasState>, WorldPointerChannel>();

function detach(channel: WorldPointerChannel): void {
    if (channel.element !== null) {
        channel.element.removeEventListener('pointermove', channel.onMove);
        channel.element.removeEventListener('pointerleave', channel.onLeave);
        channel.element = null;
    }

    if (channel.frame !== null) {
        window.cancelAnimationFrame(channel.frame);
        channel.frame = null;
    }

    channel.pending = null;
    channel.snapshot = null;
}

function channelFor(store: StoreApi<CanvasState>): WorldPointerChannel {
    const existing = channels.get(store);

    if (existing !== undefined) {
        return existing;
    }

    const emit = (): void => {
        for (const listener of channel.listeners) {
            listener();
        }
    };

    const flush = (): void => {
        channel.frame = null;

        if (channel.pending === null || channel.element === null) {
            return;
        }

        const rect = channel.element.getBoundingClientRect();
        const screen = { x: channel.pending.x - rect.left, y: channel.pending.y - rect.top };
        channel.pending = null;
        const next = toWorld(store.getState().camera, screen);

        if (channel.snapshot !== null && channel.snapshot.x === next.x && channel.snapshot.y === next.y) {
            return;
        }

        channel.snapshot = next;
        emit();
    };

    const channel: WorldPointerChannel = {
        element: null,
        listeners: new Set(),
        snapshot: null,
        pending: null,
        frame: null,
        onMove(event) {
            channel.pending = { x: event.clientX, y: event.clientY };

            // What lights up near the pointer must not re-render on every sample the pointer sends.
            if (channel.frame === null) {
                channel.frame = window.requestAnimationFrame(flush);
            }
        },
        onLeave() {
            // A frame still waiting would put the hints back after the pointer left.
            if (channel.frame !== null) {
                window.cancelAnimationFrame(channel.frame);
                channel.frame = null;
            }

            channel.pending = null;

            if (channel.snapshot === null) {
                return;
            }

            channel.snapshot = null;
            emit();
        }
    };

    channels.set(store, channel);

    return channel;
}

/*
 * Shares one rAF-coalesced `pointermove` / `pointerleave` listener and one rect lookup per frame across
 * every consumer on the same canvas, attaching while at least one subscriber is active.
 */
export function subscribeWorldPointer(store: StoreApi<CanvasState>, element: HTMLElement, listener: () => void): () => void {
    const channel = channelFor(store);

    if (channel.element !== element) {
        if (channel.element !== null) {
            detach(channel);
        }

        channel.element = element;
        element.addEventListener('pointermove', channel.onMove);
        element.addEventListener('pointerleave', channel.onLeave);
    }

    channel.listeners.add(listener);

    return () => {
        channel.listeners.delete(listener);

        if (channel.listeners.size === 0) {
            detach(channel);
        }
    };
}

export function worldPointerSnapshot(store: StoreApi<CanvasState>): Point | null {
    return channels.get(store)?.snapshot ?? null;
}
