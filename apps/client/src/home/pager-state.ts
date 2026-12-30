import { create } from 'zustand';
import { firstToShow, type ColumnCount } from './columns';

interface PagerState {
    count: ColumnCount;
    /* The column at the left, by index. */
    first: number;
    /* What waits on a person, which the bar of the first column carries. */
    waiting: number;
    /* Where somebody asked the pager to go; null once it went, so the next visit to Home does not go there again. */
    ask: { first: number } | null;
}

/* Shared by the pager and the bars in the title row, which stand apart in the window. */
export const usePager = create<PagerState>(() => ({ count: 3, first: 0, waiting: 0, ask: null }));

export function showColumn(column: number): void {
    const { first, count } = usePager.getState();
    const next = firstToShow(column, first, count);

    if (next !== first) {
        usePager.setState({ ask: { first: next } });
    }
}
