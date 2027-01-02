import { cellViewIds } from '@/layout/split';
import { useDocument } from '@/state/document';

/* The views each cell of the grid holds as tabs, column by column. */
export function tabsOfCells(): string[][] {
    return (useDocument.getState().layout?.columns ?? []).flatMap((column) => column.cells.map(cellViewIds));
}
