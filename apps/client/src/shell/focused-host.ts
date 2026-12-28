import { canSplit, cellAt, isTabHost } from '@/layout/split';
import { useDocument } from '@/state/document';

interface FocusedHost {
    /* The tab in front. */
    viewId: string;
    count: number;
    index: number;
    /* The tab in front has room to leave for a cell of its own. */
    splitOff: boolean;
}

/* The focused cell as a host of tabs, or null when it is none. */
export function focusedHost(): FocusedHost | null {
    const { layout } = useDocument.getState();
    const cell = layout === null ? null : cellAt(layout, layout.focus);
    if (layout === null || cell === null || !isTabHost(cell)) {
        return null;
    }
    const tabs = cell.tabs ?? [];

    return {
        viewId: cell.viewId,
        count: tabs.length,
        index: tabs.indexOf(cell.viewId),
        splitOff: tabs.length > 1 && canSplit(layout, layout.focus, 'right', cell.viewId)
    };
}
