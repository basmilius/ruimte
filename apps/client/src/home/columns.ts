import type { HomeCard } from '@ruimte/contracts';

export const HOME_COLUMNS = 3;

/* The first column where it stands beside the page. The sidebar of a project has a width of its own, which a person drags. */
export const OWN_WIDTH_PX = 330;

const THREE_FROM = 1080;
const TWO_FROM = 640;

export type ColumnCount = 1 | 2 | 3;

/* How many of the three columns stand side by side in this much room. */
export function columnsFor(width: number): ColumnCount {
    return width >= THREE_FROM ? 3 : width >= TWO_FROM ? 2 : 1;
}

/* The column at the left once `count` are in view, as near `wanted` as the last page allows. */
export function firstInView(wanted: number, count: ColumnCount): number {
    return Math.min(Math.max(0, wanted), HOME_COLUMNS - count);
}

export function isInView(column: number, first: number, count: ColumnCount): boolean {
    return column >= first && column < first + count;
}

/* Where the pager has to stand to bring a column in view, moving no further than it must. */
export function firstToShow(column: number, first: number, count: ColumnCount): number {
    if (isInView(column, first, count)) {
        return first;
    }

    return firstInView(column < first ? column : column - count + 1, count);
}

export interface PlacedCards {
    /* Over both agent columns, which only happens while all three columns are in view. */
    wide: HomeCard[];
    first: HomeCard[];
    second: HomeCard[];
}

/* The cards as an eye goes over the page: the wide ones, then row by row over both columns. */
export function readingOrder<Card extends Pick<HomeCard, 'column' | 'wide'>>(cards: readonly Card[]): Card[] {
    const rest = cards.filter((card) => card.wide !== true);
    const first = rest.filter((card) => card.column === 'first');
    const second = rest.filter((card) => card.column === 'second');
    const rows = Array.from({ length: Math.max(first.length, second.length) }, (_, row) => [first[row], second[row]]);

    return [...cards.filter((card) => card.wide === true), ...rows.flat().filter((card) => card !== undefined)];
}

/*
 * A wide card takes both agent columns while all three are in view. With fewer it leads the first of them, so
 * it keeps its size while a person pages.
 */
export function placeCards(cards: readonly HomeCard[], count: ColumnCount): PlacedCards {
    const wide = cards.filter((card) => card.wide === true);
    const rest = cards.filter((card) => card.wide !== true);
    const first = rest.filter((card) => card.column === 'first');
    const second = rest.filter((card) => card.column === 'second');

    return count === 3 ? { wide, first, second } : { wide: [], first: [...wide, ...first], second };
}
