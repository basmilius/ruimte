import { expect, test } from 'bun:test';
import { isStuck, pageHeight, pageOf, rowsInSight, scrolledTo, type LargeExtent } from './large-scroll';

const SHORT: LargeExtent = { rows: 1000, rowHeight: 20, viewHeight: 800 };
const LONG: LargeExtent = { rows: 10_000_000, rowHeight: 20, viewHeight: 800 };
const LONG_END = 10_000_000 * 20 - 800;

test('rows that fit a page scroll as they are', () => {
    expect(scrolledTo(12_000, { page: 0, top: 0 }, SHORT)).toEqual({ page: 12_000, top: 12_000 });
});

test('a small step moves the rows by as much, and a jump to the same share of them', () => {
    expect(scrolledTo(1100, { page: 1000, top: 50_000_000 }, LONG).top).toBe(50_000_100);

    const range = pageHeight(LONG) - LONG.viewHeight;
    expect(scrolledTo(range, { page: 0, top: 0 }, LONG).top).toBe(LONG_END);
    expect(scrolledTo(range / 2, { page: 0, top: 0 }, LONG).top).toBeCloseTo(LONG_END / 2);
});

test('the place of the page for the rows at the top leads back to those rows', () => {
    const page = pageOf(123_456_789, LONG);

    expect(scrolledTo(page, { page: 0, top: 0 }, LONG).top).toBeCloseTo(123_456_789, 3);
    expect(pageOf(LONG_END, LONG)).toBe(pageHeight(LONG) - LONG.viewHeight);
});

test('a page at its edge is stuck only while rows are left past it', () => {
    expect(isStuck({ page: 0, top: 400 }, LONG)).toBe(true);
    expect(isStuck({ page: 0, top: 0 }, LONG)).toBe(false);
    expect(isStuck({ page: pageHeight(LONG) - 800, top: LONG_END - 500 }, LONG)).toBe(true);
    expect(isStuck({ page: pageHeight(LONG) - 800, top: LONG_END }, LONG)).toBe(false);
});

test('the rows in sight stay within the file', () => {
    expect(rowsInSight(0, SHORT, 10)).toEqual({ first: 0, end: 50 });
    expect(rowsInSight(19_200, SHORT, 10)).toEqual({ first: 950, end: 1000 });
});
