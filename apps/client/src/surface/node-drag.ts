import { rectDropPreview } from '@adecore/ui';
import { hideDropPreview, showDropPreview } from '@/surface/drop-preview';

/*
 * A selection carried off its canvas. The move on a canvas is the canvas's own pointer gesture; once the
 * pointer leaves that canvas, the canvas hands the drag over to this module, which owns the rest: it follows
 * the pointer on the window, draws a chip beside it, finds what the pointer is over and ends on a release
 * or Escape, or hands the move back once the pointer is over its own canvas again. One owner per phase
 * keeps the drag alive when the source canvas leaves the screen, which opening a target in the source's
 * own cell does.
 */

/* How long the pointer stays over a tab or a sidebar row before that view opens. */
export const HOLD_MS = 600;

/* Set on the tab or the sidebar row that would take the drop, for the styles to light up. */
export const NODE_DROP_ATTRIBUTE = 'data-node-drop';

export interface ClientPoint {
    clientX: number;
    clientY: number;
}

export type NodeDropPlace = 'tab' | 'row' | 'cell';

/* What the pointer is over: the view an element stands for, and whether that element is a tab, a sidebar row or a cell. */
export interface NodeDropSpot {
    viewId: string;
    place: NodeDropPlace;
    element: HTMLElement;
}

/* What a drag is about, said by whoever starts it; this module knows no canvas and no project. */
export interface NodeDragHost {
    /* The view the drag came from. Only a cell that shows it takes the selection back. */
    sourceViewId: string;
    /* What the chip says: the title of the one node, or the count of what is carried. */
    label: string;
    /* Whether a view takes the drop. */
    takes(viewId: string): boolean;
    /* Opens the view of a tab or a sidebar row the pointer was held over, as a click on it would. */
    open(spot: NodeDropSpot): void;
    /* The release over a target. */
    drop(spot: NodeDropSpot, pointer: ClientPoint): void;
    /*
     * The pointer is back over the canvas the drag came from. True when that canvas took its move back,
     * which ends the drag here: from then on the selection follows the pointer as it did before it left.
     */
    resume(spot: NodeDropSpot, pointer: ClientPoint): boolean;
    /* The release over the canvas the drag came from, when that canvas could not take its move back. */
    back(spot: NodeDropSpot, pointer: ClientPoint): void;
}

/* What a drag draws with and looks around with, so its rules run without a page. */
export interface NodeDragSurface {
    spotAt(pointer: ClientPoint): NodeDropSpot | null;
    /* Moves the chip, and says whether a release here would move nothing. */
    chip(pointer: ClientPoint, refused: boolean): void;
    /* Marks where the drop would land, or nothing. */
    light(spot: NodeDropSpot | null): void;
    end(): void;
}

export interface NodeDragSession {
    move(pointer: ClientPoint): void;
    release(pointer: ClientPoint): void;
    /* Ends the drag with nothing moved. A view it opened stays open. */
    cancel(): void;
}

type Closest = Pick<Element, 'closest'>;

/* A tab before a cell, since the tabs of a cell stand inside it. */
const PLACES: readonly (readonly [NodeDropPlace, string, (element: HTMLElement) => string | undefined])[] = [
    ['tab', '[data-tab-id]', (element) => element.dataset.tabId],
    ['row', '[data-sidebar-row][data-view-id]', (element) => element.dataset.viewId],
    ['cell', '[data-split-cell][data-view-id]', (element) => element.dataset.viewId]
];

/* The place an element is part of, by the attributes a tab, a sidebar row and a cell name their view with. */
export function spotUnder(element: Closest | null): NodeDropSpot | null {
    if (element === null) {
        return null;
    }

    for (const [place, selector, viewOf] of PLACES) {
        const found = element.closest<HTMLElement>(selector);
        const viewId = found === null ? undefined : viewOf(found);

        if (found !== null && viewId !== undefined && viewId !== '') {
            return { viewId, place, element: found };
        }
    }

    return null;
}

type Over = { spot: NodeDropSpot; kind: 'target' | 'home' };

function sameSpot(first: NodeDropSpot | null, second: NodeDropSpot | null): boolean {
    return first === second || (first !== null && second !== null && first.element === second.element && first.viewId === second.viewId);
}

/* The rules of a drag off its canvas: what the pointer is over, what lights up, when a view opens and where a release goes. */
export function nodeDragSession(host: NodeDragHost, surface: NodeDragSurface): NodeDragSession {
    let over: Over | null = null;
    let hold: ReturnType<typeof setTimeout> | null = null;
    let ended = false;

    const stopHold = (): void => {
        if (hold !== null) {
            clearTimeout(hold);
            hold = null;
        }
    };

    const weigh = (spot: NodeDropSpot | null): Over | null => {
        if (spot === null) {
            return null;
        }

        if (spot.viewId === host.sourceViewId) {
            // Its own tab or row is no place to put it back; its canvas is.
            return spot.place === 'cell' ? { spot, kind: 'home' } : null;
        }

        return host.takes(spot.viewId) ? { spot, kind: 'target' } : null;
    };

    const look = (pointer: ClientPoint): void => {
        const next = weigh(surface.spotAt(pointer));

        if (sameSpot(over?.spot ?? null, next?.spot ?? null) && over?.kind === next?.kind) {
            return;
        }

        over = next;
        stopHold();
        surface.light(next?.kind === 'target' ? next.spot : null);

        if (next?.kind === 'target' && next.spot.place !== 'cell') {
            const { spot } = next;

            // Once per stay: the view is a cell under the pointer after it, and the person chooses the place there.
            hold = setTimeout(() => {
                hold = null;
                host.open(spot);
            }, HOLD_MS);
        }
    };

    const end = (): void => {
        ended = true;
        stopHold();
        surface.end();
    };

    return {
        move(pointer) {
            if (ended) {
                return;
            }

            look(pointer);

            if (over?.kind === 'home' && host.resume(over.spot, pointer)) {
                end();

                return;
            }

            surface.chip(pointer, over === null);
        },
        release(pointer) {
            if (ended) {
                return;
            }

            // Looked up again, since a view the hold opened changed the page without the pointer moving.
            look(pointer);

            const landed = over;

            end();

            if (landed?.kind === 'target') {
                host.drop(landed.spot, pointer);
            } else if (landed?.kind === 'home') {
                host.back(landed.spot, pointer);
            }
        },
        cancel() {
            if (!ended) {
                end();
            }
        }
    };
}

/* The chip stands below and to the right of the pointer, clear of what the pointer points at. */
const CHIP_OFFSET = 14;

const CHIP_LOOK =
    'pointer-events-none fixed left-0 top-0 max-w-60 truncate rounded-md border border-border bg-surface-raised px-2 py-1 text-xs text-text shadow-lg ' +
    'data-[refused]:text-text-faint data-[refused]:opacity-70';

/* A cell's box in the coordinates of its grid, which is where the one drop preview is drawn. */
function previewCell(cell: HTMLElement): void {
    const grid = cell.closest('[data-split-grid]')?.getBoundingClientRect();

    if (grid === undefined) {
        return;
    }

    const box = cell.getBoundingClientRect();

    showDropPreview(
        rectDropPreview({
            x: Math.round(box.left - grid.left),
            y: Math.round(box.top - grid.top),
            width: Math.round(box.width),
            height: Math.round(box.height)
        })
    );
}

type ElementAt = (clientX: number, clientY: number) => Element | null;

function pageSurface(label: string, elementAt: ElementAt): NodeDragSurface {
    const chip = document.createElement('div');
    let lit: HTMLElement | null = null;

    // Over every layer of the page, as the picture of an HTML drag is.
    chip.style.zIndex = '2147483647';
    chip.className = CHIP_LOOK;
    chip.textContent = label;
    chip.setAttribute('data-node-drag-chip', '');
    chip.setAttribute('aria-hidden', 'true');
    document.body.append(chip);

    const dim = (): void => {
        lit?.removeAttribute(NODE_DROP_ATTRIBUTE);
        lit = null;
    };

    return {
        spotAt: (pointer) => spotUnder(elementAt(pointer.clientX, pointer.clientY)),
        chip(pointer, refused) {
            chip.style.transform = `translate(${Math.round(pointer.clientX + CHIP_OFFSET)}px, ${Math.round(pointer.clientY + CHIP_OFFSET)}px)`;
            chip.toggleAttribute('data-refused', refused);
        },
        light(spot) {
            dim();

            if (spot?.place === 'cell') {
                previewCell(spot.element);

                return;
            }

            // Not at once: the pointer may be on its way to the next cell, and the preview then glides there.
            hideDropPreview(true);

            if (spot !== null) {
                spot.element.setAttribute(NODE_DROP_ATTRIBUTE, '');
                lit = spot.element;
            }
        },
        end() {
            dim();
            chip.remove();
            hideDropPreview();
        }
    };
}

let lookup: ElementAt | null = null;

/*
 * The lookup of what is under the pointer, for a test: its page has no layout, so it names the element
 * itself. Null puts the page's own back.
 */
export function lookUpElementsWith(next: ElementAt | null): void {
    lookup = next;
}

let live: NodeDragSession | null = null;

export function nodeDragging(): boolean {
    return live !== null;
}

/* Ends the drag under way with nothing moved; false when there is none. */
export function cancelNodeDrag(): boolean {
    if (live === null) {
        return false;
    }

    live.cancel();

    return true;
}

/*
 * Takes over a drag whose pointer is down, from the canvas that let go of it. The pointer is no longer
 * captured, so the window hears it wherever it goes.
 */
export function startNodeDrag(host: NodeDragHost, pointer: ClientPoint & { pointerId: number }): void {
    cancelNodeDrag();

    const surface = pageSurface(host.label, (x, y) => (lookup === null ? document.elementFromPoint(x, y) : lookup(x, y)));
    const offs: (() => void)[] = [];

    // In the capture phase, since what the pointer crosses may stop the event before it reaches the window.
    const listen = <K extends keyof WindowEventMap>(type: K, handler: (event: WindowEventMap[K]) => void): void => {
        window.addEventListener(type, handler, true);
        offs.push(() => window.removeEventListener(type, handler, true));
    };

    /* Embedded pages take the pointer before the page under them sees it, so they step out of its way as
       for an HTML drag (`surface/view-drag.ts`). That module ends the mark on every pointer move, which an
       HTML drag never sends; this drag is made of them, so each one sets it again before it looks. */
    const mark = (): void => {
        document.body.toggleAttribute('data-dragging', true);
    };

    const session = nodeDragSession(host, {
        ...surface,
        end() {
            surface.end();

            for (const off of offs.splice(0)) {
                off();
            }

            document.body.toggleAttribute('data-dragging', false);
            live = null;
        }
    });
    const mine = (event: PointerEvent): boolean => event.pointerId === pointer.pointerId;

    live = session;
    listen('pointermove', (event) => {
        if (!mine(event)) {
            return;
        }

        // Let go outside the window, where no release is heard since the canvas gave up its capture: nothing is held any more, so nothing is carried.
        if (event.buttons === 0) {
            session.cancel();

            return;
        }

        mark();
        session.move(event);
    });
    listen('pointerup', (event) => {
        if (mine(event)) {
            session.release(event);
        }
    });
    listen('pointercancel', (event) => {
        if (mine(event)) {
            session.cancel();
        }
    });
    // The drag is the one thing Escape ends while it lasts, so the key goes no further than this.
    listen('keydown', (event) => {
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            session.cancel();
        }
    });
    // The press began on the canvas, and a pointer that is no longer captured would select the text it crosses.
    listen('selectstart', (event) => event.preventDefault());
    // Only the window's own: this listener captures, so it also hears the blur of whatever had the keyboard on a canvas that a held tab or row just replaced.
    listen('blur', (event) => {
        if (event.target === event.currentTarget) {
            session.cancel();
        }
    });
    mark();
    session.move(pointer);
}
