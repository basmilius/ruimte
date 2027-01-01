import type { HomeCard, HomeDocument } from '@ruimte/contracts';
import { useState } from 'react';
import { readingOrder } from './columns';

export interface Arrival {
    /* Its place among the cards that come with it, which follow each other in. */
    turn: number;
    /* A new or moved card opens room for itself; one that is laid out again, or stands on the first page a person sees, has it. */
    opens: boolean;
}

interface SeenCard extends Pick<HomeCard, 'column' | 'wide' | 'revision' | 'pending'> {
    /* The write of the page that last emptied it to be written anew; 0 before any did. */
    laid: number;
}

interface Arrivals {
    arrived: ReadonlyMap<string, Arrival>;
    /* The cards that stood there and say something else, and whether that is the first thing they say. */
    changed: ReadonlyMap<string, 'filled' | 'rewritten'>;
    cards: ReadonlyMap<string, SeenCard>;
}

interface Seen extends Arrivals {
    page: string;
    rev: number;
}

const NONE: Arrivals = { arrived: new Map(), changed: new Map(), cards: new Map() };

/* What the last change of a page brought. All of the first page a person sees is new. */
export function useArrivals(page: string, document: HomeDocument | null): Arrivals {
    const [seen, setSeen] = useState<Seen | null>(null);

    if (document === null || (seen?.page === page && seen.rev === document.rev)) {
        return seen ?? NONE;
    }

    const arrivals = arrivalsOf(seen?.page === page ? seen.cards : null, document);
    setSeen({ page, rev: document.rev, ...arrivals });

    return arrivals;
}

export function arrivalsOf(before: Arrivals['cards'] | null, document: Pick<HomeDocument, 'rev' | 'cards'>): Arrivals {
    const arrived = new Map<string, Arrival>();
    const changed = new Map<string, 'filled' | 'rewritten'>();
    const cards = new Map<string, SeenCard>();

    for (const { id, column, wide, revision, pending } of readingOrder(document.cards)) {
        const old = before?.get(id);
        const stood = old !== undefined && old.column === column && (old.wide ?? false) === (wide ?? false);
        const emptied = old !== undefined && old.pending !== true && pending === true;
        cards.set(id, { column, wide, revision, pending, laid: emptied ? document.rev : (old?.laid ?? 0) });

        if (!stood || emptied) {
            arrived.set(id, { turn: arrived.size, opens: before !== null && !stood });
        } else if (old.revision !== revision && pending !== true) {
            changed.set(id, old.pending === true ? 'filled' : 'rewritten');
        }
    }

    return { arrived, changed, cards };
}
