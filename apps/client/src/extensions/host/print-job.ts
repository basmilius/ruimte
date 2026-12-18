import { createContext, useContext, useLayoutEffect, useState, type ComponentType, type ReactNode } from 'react';

/*
 * What every window holds of a render before one starts: the drawing in progress and the document view of `files`.
 * Kept apart from `print-render`, which the start screen must not load.
 */

/* The components of a render that are not drawn yet, each by the token of its `useRenderReady`. */
export class RenderHolds {
    private readonly pending = new Set<object>();
    private readonly released = new WeakSet<object>();

    hold(token: object): () => void {
        if (!this.released.has(token)) {
            this.pending.add(token);
        }

        return () => {
            this.pending.delete(token);
        };
    }

    release(token: object): void {
        this.released.add(token);
        this.pending.delete(token);
    }

    get done(): boolean {
        return this.pending.size === 0;
    }
}

export interface PrintJob {
    // A fresh drawing per render, so a failure or a hold of the one before never carries over.
    id: number;
    node: ReactNode;
    theme: 'light' | 'dark';
    css: string | null;
    width: number;
    holds: RenderHolds;
    mounted(root: HTMLElement): void;
    settled(): void;
    failed(error: unknown): void;
}

export type FileDocument = ComponentType<{ path: string; text: string; readImage: (path: string) => Promise<Blob> }>;

export const PRINT_ROOT_ID = 'ruimte-print-root';

let job: PrintJob | null = null;
let fileDocument: FileDocument | null = null;
const listeners = new Set<() => void>();

export function setPrintJob(next: PrintJob | null): void {
    job = next;

    for (const listener of listeners) {
        listener();
    }
}

export function subscribePrintJob(listener: () => void): () => void {
    listeners.add(listener);

    return () => {
        listeners.delete(listener);
    };
}

/* What a render draws now, or null between renders. */
export function currentPrintJob(): PrintJob | null {
    return job;
}

export const RenderHoldsContext = createContext<RenderHolds | null>(null);

/* Holds the render it is drawn in until `ready()`; outside a render it holds nothing. */
export function useRenderReady(): () => void {
    const holds = useContext(RenderHoldsContext);
    const [token] = useState(() => ({}));

    // A layout effect runs before the passive one that says the drawing settled, so the hold is there when that is read.
    useLayoutEffect(() => holds?.hold(token), [holds, token]);

    return () => holds?.release(token);
}

/* Handed over from `files`, which draws a document as its node does and which this folder cannot import. */
export function provideFileDocument(component: FileDocument): void {
    fileDocument = component;
}

export function providedFileDocument(): FileDocument | null {
    return fileDocument;
}
