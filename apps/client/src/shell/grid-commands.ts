import i18next from 'i18next';
import { closeCellAction, focusCellAction, splitAction } from '@/action-port/person-actions';
import { defineBehaviors, takeKey, type KeyPress } from '@/commands/behavior';
import { focusedClosableTab, focusedHostTab, keyFree, onNonCanvasView } from '@/commands/key-context';
import { cellCount, cellsRightOf, focusDirection, maximizedCell, type SplitDirection } from '@/layout/split';
import { stepView, viewStepTarget } from '@/project/views';
import { anyDialogOpen } from '@/registry/dialog-state';
import { focusedHost } from '@/shell/focused-host';
import { focusedCanvas, maximizeTargetOf } from '@/state/canvas';
import { closeCellsRightOfGuarded, closeOtherCellsGuarded } from '@/state/cell-close';
import { useDocument } from '@/state/document';
import { closeTabGuarded } from '@/state/tab-close';

function focusing(direction: SplitDirection) {
    return {
        run: () => focusCellAction(direction),
        key(press: KeyPress): boolean {
            const { layout } = useDocument.getState();
            if (layout !== null && focusDirection(layout, direction) !== layout) {
                takeKey(press, () => focusCellAction(direction));
            }

            return true;
        }
    };
}

function steppingView(delta: 1 | -1) {
    return {
        run: () => stepView(delta),
        key(press: KeyPress): boolean {
            if (viewStepTarget(delta) !== null) {
                takeKey(press, () => stepView(delta));
            }

            return true;
        }
    };
}

function steppingTab(delta: 1 | -1) {
    return {
        run: () => useDocument.getState().stepTab(delta),
        offered: () => (focusedHost()?.count ?? 0) > 1,
        /* Stepping between the tabs of the focused host, whatever the host holds: a terminal in it hands the key back so it never reaches the PTY. */
        key: (press: KeyPress) => focusedHostTab() !== null && takeKey(press, () => useDocument.getState().stepTab(delta))
    };
}

function movingTab(delta: 1 | -1) {
    return {
        run: () => {
            const tab = focusedHostTab();
            if (tab !== null) {
                useDocument.getState().moveTab(tab, delta);
            }
        },
        offered: () => {
            const host = focusedHost();

            return host !== null && (delta === -1 ? host.index > 0 : host.index < host.count - 1);
        },
        key: (press: KeyPress) => {
            const tab = focusedHostTab();

            return tab !== null && takeKey(press, () => useDocument.getState().moveTab(tab, delta));
        }
    };
}

export const GRID_BEHAVIORS = defineBehaviors({
    'tab-close': {
        run: () => void closeTabGuarded(focusedHost()?.viewId ?? useDocument.getState().activeViewId ?? ''),
        offered: () => focusedHost() !== null
    },
    'close-cell': {
        run: () => closeCellAction(),
        /* A host closes its tab in front, and the cell goes with the last one, so one key walks out of a stack of tabs and then out of the cell that held them. Off macOS the window menu's Close answers Ctrl+W, so the key is always taken there. */
        key: (press) => {
            // A held key would walk on through the cells, and behind a dialog none may close. Still taken, or the window's Close answers it.
            if (press.event.repeat || anyDialogOpen() || !keyFree(press.event.target)) {
                press.event.preventDefault();

                return true;
            }
            const tab = focusedClosableTab();
            if (tab !== null) {
                return takeKey(press, () => void closeTabGuarded(tab));
            }
            const closes = useDocument.getState().layout !== null;
            if (closes || !press.apple) {
                press.event.preventDefault();
            }
            if (closes) {
                closeCellAction();
            }

            return true;
        }
    },
    'cell-close-others': {
        run: () => {
            const { layout } = useDocument.getState();
            if (layout !== null) {
                void closeOtherCellsGuarded(layout.focus);
            }
        },
        offered: () => {
            const { layout } = useDocument.getState();

            return layout !== null && cellCount(layout) > 1;
        }
    },
    'cell-close-right': {
        run: () => {
            const { layout } = useDocument.getState();
            if (layout !== null) {
                void closeCellsRightOfGuarded(layout.focus);
            }
        },
        offered: () => {
            const { layout } = useDocument.getState();

            return layout !== null && cellCount(layout) > 1 && cellsRightOf(layout, layout.focus) > 0;
        }
    },
    'split-right': { run: () => splitAction('right'), key: (press) => takeKey(press, () => splitAction('right')) },
    'split-down': { run: () => splitAction('down'), key: (press) => takeKey(press, () => splitAction('down')) },
    'tab-move-left': movingTab(-1),
    'tab-move-right': movingTab(1),
    'tab-previous': steppingTab(-1),
    'tab-next': steppingTab(1),
    'tab-split-off': {
        run: () => {
            const host = focusedHost();
            if (host !== null) {
                void useDocument.getState().splitTabOff(host.viewId);
            }
        },
        offered: () => focusedHost()?.splitOff === true
    },
    'cell-maximize': {
        run: () => useDocument.getState().toggleMaximized(),
        offered: () => {
            const { layout, maximized } = useDocument.getState();
            if (layout === null || cellCount(layout) <= 1) {
                return false;
            }
            const filling = maximizedCell(layout, maximized) !== null;
            // The key goes to a node first, so this row only shows it when no node would take it.
            const nodeTakesKey = !onNonCanvasView() && maximizeTargetOf(focusedCanvas().getState()) !== null;

            return {
                ...(filling ? { label: i18next.t('shell:viewMenu.restoreSplit') } : {}),
                ...(nodeTakesKey ? { shortcut: null } : {})
            };
        },
        /* A node on the canvas goes first; without one the key is the grid's, and with one cell and nothing maximized it is let go, since there is nothing to fill. */
        key: (press) => {
            const canvas = focusedCanvas().getState();
            const node = onNonCanvasView() ? null : maximizeTargetOf(canvas);
            if (node !== null) {
                return takeKey(press, () => canvas.toggleMaximizedNode(node));
            }
            const state = useDocument.getState();
            if (state.maximized !== null || (state.layout !== null && cellCount(state.layout) > 1)) {
                takeKey(press, () => state.toggleMaximized());
            }

            return true;
        }
    },
    'focus-left': focusing('left'),
    'focus-right': focusing('right'),
    'focus-up': focusing('up'),
    'focus-down': focusing('down'),
    'view-previous': steppingView(-1),
    'view-next': steppingView(1)
});
