/*
 * Scrolling through more rows than a page can be tall: Chromium lays nothing out past about 33 million
 * pixels, which a log of two million lines reaches. The scrolled element is then shorter than its rows
 * together. A small step moves the rows by as much as the page, so a wheel feels as it always does, and
 * a jump, such as a drag of the scrollbar, lands on the same share of the rows.
 */

const MAX_HEIGHT = 8_000_000;

export interface LargeScroll {
    /* Where the element is scrolled to. */
    page: number;

    /* The pixel of all the rows together that stands at the top. */
    top: number;
}

export interface LargeExtent {
    rows: number;
    rowHeight: number;
    viewHeight: number;
}

export function pageHeight({ rows, rowHeight }: LargeExtent): number {
    return Math.min(rows * rowHeight, MAX_HEIGHT);
}

function rangesOf(extent: LargeExtent): { page: number; top: number } {
    return {
        page: Math.max(pageHeight(extent) - extent.viewHeight, 0),
        top: Math.max(extent.rows * extent.rowHeight - extent.viewHeight, 0)
    };
}

function clamp(value: number, max: number): number {
    return Math.min(Math.max(value, 0), max);
}

/* Where the element belongs for these rows at the top. */
export function pageOf(top: number, extent: LargeExtent): number {
    const range = rangesOf(extent);

    return range.top === 0 ? 0 : (clamp(top, range.top) / range.top) * range.page;
}

export function scrolledTo(page: number, previous: LargeScroll, extent: LargeExtent): LargeScroll {
    const range = rangesOf(extent);

    if (range.top === range.page) {
        return { page, top: page };
    }

    const step = page - previous.page;

    if (Math.abs(step) <= extent.viewHeight * 2) {
        return { page, top: clamp(previous.top + step, range.top) };
    }

    return { page, top: range.page === 0 ? 0 : (clamp(page, range.page) / range.page) * range.top };
}

/* Whether the element ran into an edge the rows have not reached, so it has to move before a wheel goes on. */
export function isStuck({ page, top }: LargeScroll, extent: LargeExtent): boolean {
    const range = rangesOf(extent);

    return (page <= 0 && top > 0) || (page >= range.page - 1 && top < range.top - 1);
}

/* The rows in sight, with some around them that are drawn before they come into view. */
export function rowsInSight(top: number, { rows, rowHeight, viewHeight }: LargeExtent, around: number): { first: number; end: number } {
    return {
        first: Math.max(Math.floor(top / rowHeight) - around, 0),
        end: Math.min(Math.ceil((top + viewHeight) / rowHeight) + around, rows)
    };
}
