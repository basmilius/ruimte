import type { HomeCard, HomeDocument } from '@ruimte/contracts';
import { useState } from 'react';

interface Arrivals {
    /* The cards that came or moved, each with its place among them. */
    arrived: ReadonlyMap<string, number>;
    /* The cards that stood there and say something else, and whether that is the first thing they say. */
    changed: ReadonlyMap<string, 'filled' | 'rewritten'>;
}

interface Seen extends Arrivals {
    page: string;
    rev: number;
    cards: ReadonlyMap<string, Pick<HomeCard, 'column' | 'revision' | 'pending'>>;
}

const NONE: Arrivals = { arrived: new Map(), changed: new Map() };

/* What the last change of a page brought. The first page a person sees brings nothing, since all of it is new. */
export function useArrivals(page: string, document: HomeDocument | null): Arrivals {
    const [seen, setSeen] = useState<Seen | null>(null);

    if (document === null || (seen?.page === page && seen.rev === document.rev)) {
        return seen ?? NONE;
    }

    const cards = new Map(document.cards.map(({ id, column, revision, pending }) => [id, { column, revision, pending }]));
    const before = seen?.page === page ? seen.cards : null;
    const arrivals = before === null ? NONE : arrivalsOf(before, cards);
    setSeen({ page, rev: document.rev, cards, ...arrivals });

    return arrivals;
}

function arrivalsOf(before: Seen['cards'], cards: Seen['cards']): Arrivals {
    const came = [...cards].filter(([id, { column }]) => before.get(id)?.column !== column).map(([id]) => id);
    const changed = [...cards].filter(([id, { column, revision, pending }]) => {
        const old = before.get(id);

        return old !== undefined && old.column === column && old.revision !== revision && pending !== true;
    });

    return {
        arrived: new Map(came.map((id, index) => [id, index])),
        changed: new Map(changed.map(([id]) => [id, before.get(id)?.pending === true ? 'filled' : 'rewritten']))
    };
}
