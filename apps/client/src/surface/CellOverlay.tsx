import { useContext, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cellElement, subscribeCells } from '@/layout/cell-rects';
import { shownViewIdsIn } from '@/layout/split';
import { useDocument } from '@/state/document';
import { CellViewContext } from '@/state/workspace-stores';
import { DropPreview } from '@/surface/DropPreview';
import { focusCellOfView } from '@/surface/guest-focus';

/*
 * What a cell draws over the pages parked above it. A <webview> loses its page the moment it changes
 * parent, and a state-preserving move does not save it either, so the parking layer keeps one place
 * in the document and everything that has to stand over a page is drawn here instead, in a box that
 * follows the cell it belongs to (`browser/WebviewParking.tsx`).
 */

/* Two slots per cell in a fixed order, since the order of two portals into one box is the order they
   mounted in. The cell's own chrome stands over the view's, the way it did inside the cell. */
type Slot = 'view' | 'cell';

const hosts = new Map<string, Record<Slot, HTMLElement>>();
const listeners = new Set<() => void>();

function announce(): void {
    for (const listener of [...listeners]) {
        listener();
    }
}

function subscribeHosts(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

/* Draws its children over the pages, in the cell around it. Outside a cell they stay where they are. */
export function CellOverlay({ slot, children }: { readonly slot: Slot; readonly children: ReactNode }) {
    const viewId = useContext(CellViewContext);
    const host = useSyncExternalStore(subscribeHosts, () => (viewId === null ? null : (hosts.get(viewId)?.[slot] ?? null)));
    return host === null ? <>{children}</> : createPortal(children, host);
}

function OverlayBox({ viewId }: { readonly viewId: string }) {
    const view = useRef<HTMLDivElement>(null);
    const cell = useRef<HTMLDivElement>(null);

    useLayoutEffect(() => {
        hosts.set(viewId, { view: view.current!, cell: cell.current! });
        announce();
        return () => {
            hosts.delete(viewId);
            announce();
        };
    }, [viewId]);

    return (
        <div
            // An extension's canvas overlay looks inside this box for what stands at the bottom of the canvas (`canvas/overlay-attributes.ts`).
            data-canvas-overlay=""
            className="pointer-events-none absolute top-0 left-0 origin-top-left overflow-hidden"
            style={{ visibility: 'hidden' }}
            /* The cell under this box never sees the press, so chrome outside the focused cell says
               for itself which cell the keyboard goes to. */
            onPointerDownCapture={() => focusCellOfView(viewId)}
            onFocusCapture={() => focusCellOfView(viewId)}
        >
            {/* Isolated, so a z-index inside one slot never reaches past it. */}
            <div ref={view} className="pointer-events-none absolute inset-0 isolate" />
            <div ref={cell} className="pointer-events-none absolute inset-0 isolate" />
        </div>
    );
}

export function CellOverlayLayer() {
    const layout = useDocument((s) => s.layout);
    // Kept by hand: an effect depends on it.
    const ids = useMemo(() => (layout === null ? [] : shownViewIdsIn(layout)), [layout]);
    const root = useRef<HTMLDivElement>(null);

    useLayoutEffect(() => {
        const place = (): void => {
            const box = root.current?.getBoundingClientRect();
            for (const [viewId, slots] of hosts) {
                const element = slots.view.parentElement;
                const cell = box === undefined ? null : cellElement(viewId);
                if (element === null) {
                    continue;
                }
                if (cell === null) {
                    element.style.visibility = 'hidden';
                    continue;
                }
                const rect = cell.getBoundingClientRect();
                element.style.visibility = 'visible';
                element.style.transform = `translate(${rect.left - box!.left}px, ${rect.top - box!.top}px)`;
                element.style.width = `${rect.width}px`;
                element.style.height = `${rect.height}px`;
                element.style.borderRadius = getComputedStyle(cell).borderRadius;
            }
        };
        let queued = false;
        let stopped = false;
        /* A cell or a box that comes or goes says so in the middle of a commit, where measuring lays
           out a document that is half changed. So the boxes are placed once, after the commit. */
        const placeSoon = (): void => {
            if (queued) {
                return;
            }
            queued = true;
            queueMicrotask(() => {
                queued = false;
                if (!stopped) {
                    place();
                }
            });
        };
        place();
        const offHosts = subscribeHosts(placeSoon);
        const offCells = subscribeCells(placeSoon);
        // A cell moves with the window as well, and a resize moves no state at all.
        window.addEventListener('resize', place);
        return () => {
            stopped = true;
            offHosts();
            offCells();
            window.removeEventListener('resize', place);
        };
    }, [ids]);

    return (
        <div ref={root} className="pointer-events-none absolute inset-0 overflow-hidden">
            {ids.map((viewId) => (
                <OverlayBox key={viewId} viewId={viewId} />
            ))}
            {/* Mounted with the grid's layer, though it draws on the body: the tab of a lone cell reaches into the top row. */}
            <DropPreview />
        </div>
    );
}
