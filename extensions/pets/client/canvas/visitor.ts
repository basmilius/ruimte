import { PET_HEIGHT, PET_WIDTH } from '../pet-state';
import { coversOtherNode, hitBoxAt, visitorPlace, type PetNode, type Rect } from './placement';

/* How long after the last visit, or after a canvas opened, a pet may drop by: somewhere in this window. */
export const VISIT_GAP_MS = { min: 20 * 60_000, max: 60 * 60_000 } as const;

export const VISIT_MS = 4_000;

export interface VisitClock {
    setTimeout(run: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
    random(): number;
}

/* A canvas that can take a visitor. It may look around first; one that is busy, out of sight or without room calls `pass`. */
type VisitHost = (pass: () => void) => void;

function visitDelay(random: () => number): number {
    return Math.round(VISIT_GAP_MS.min + random() * (VISIT_GAP_MS.max - VISIT_GAP_MS.min));
}

/*
 * One clock for the whole page, so two canvases side by side do not each bring a visitor. It runs only
 * while a canvas is registered, which a canvas does only while Pets is off and the visitor is not.
 * A visit goes to the canvas that registered last, or the one before it if that one passes.
 */
export function createVisitor(clock: VisitClock) {
    const hosts: VisitHost[] = [];
    let timer: unknown = null;

    const schedule = (): void => {
        timer = clock.setTimeout(fire, visitDelay(clock.random));
    };

    /* The canvas that came last of these, then the ones before it. One that went while another looked is skipped. */
    const ask = (among: readonly VisitHost[]): void => {
        const host = among.at(-1);

        if (host === undefined) {
            return;
        }

        const before = among.slice(0, -1);

        if (hosts.includes(host)) {
            host(() => ask(before));
        } else {
            ask(before);
        }
    };

    function fire(): void {
        timer = null;
        ask([...hosts]);
        if (hosts.length > 0) {
            schedule();
        }
    }

    return {
        host(host: VisitHost): () => void {
            hosts.push(host);
            if (timer === null) {
                schedule();
            }
            return () => {
                const at = hosts.indexOf(host);
                if (at >= 0) {
                    hosts.splice(at, 1);
                }
                if (hosts.length === 0 && timer !== null) {
                    clock.clearTimeout(timer);
                    timer = null;
                }
            };
        }
    };
}

export interface VisitSpot {
    nodeId: string;
    x: number;
    y: number;
}

/*
 * A node on screen whose top edge has room for a visitor in view, picked at random; none when no node
 * offers it. A spot where the figure would stand on another node is no room: a visitor never covers work.
 */
export function visitSpot(nodes: readonly PetNode[], visible: Rect, random: () => number): VisitSpot | null {
    const spots = nodes
        .filter((node) => node.kind !== 'group' && !node.hidden)
        .map((node) => ({ nodeId: node.id, ...visitorPlace(node) }))
        .filter(
            (spot) => spot.x >= visible.x && spot.y >= visible.y && spot.x + PET_WIDTH <= visible.x + visible.w && spot.y + PET_HEIGHT <= visible.y + visible.h
        )
        .filter((spot) => !coversOtherNode(hitBoxAt(spot), spot.nodeId, nodes));
    if (spots.length === 0) {
        return null;
    }
    return spots[Math.min(spots.length - 1, Math.floor(random() * spots.length))];
}
