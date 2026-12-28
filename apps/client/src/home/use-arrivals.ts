import type { HomeDocument } from '@ruimte/contracts';
import { useState } from 'react';

interface Seen {
    page: string;
    rev: number;
    columns: ReadonlyMap<string, string>;
    arrived: ReadonlySet<string>;
}

const NONE: ReadonlySet<string> = new Set();

/* The cards that came or moved with the last change of a page. The first page a person sees has none, since all of it is new. */
export function useArrivals(page: string, document: HomeDocument | null): ReadonlySet<string> {
    const [seen, setSeen] = useState<Seen | null>(null);

    if (document === null || (seen?.page === page && seen.rev === document.rev)) {
        return seen?.arrived ?? NONE;
    }

    const columns = new Map(document.cards.map((card) => [card.id, card.column]));
    const before = seen?.page === page ? seen.columns : null;
    const arrived = before === null ? NONE : new Set([...columns].filter(([id, column]) => before.get(id) !== column).map(([id]) => id));
    setSeen({ page, rev: document.rev, columns, arrived });

    return arrived;
}
