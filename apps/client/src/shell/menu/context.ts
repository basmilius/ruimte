import { isApplePlatform } from '@adecore/ui';
import { isOpenableView } from '@ruimte/contracts';
import type { MenuContext, MenuHost } from '@/commands/menu-context';
import { menuFactsOf } from '@/commands/menu-facts';
import { keepAwakeAvailable, keepAwakeChoice } from '@/controllers/keep-awake';
import { desktop } from '@/desktop/bridge';
import { extensionsInSafeMode } from '@/extensions/safe-mode';
import { canSplit, cellCount, cellsRightOf, focusDirection, freeViewFor, maximizedCell, type SplitDirection } from '@/layout/split';
import { viewStepTarget } from '@/project/views';
import { canOpenWindows } from '@/project/windows';
import { focusedHost } from '@/shell/focused-host';
import { activeViewOf, useDocument } from '@/state/document';
import { hasLocalMachine } from '@/state/local-machine';
import { isScratchProject, shownFolderOf, useProject } from '@/state/project';
import { useUi } from '@/state/ui';
import { nameOf } from '@/views/active-view';
import { windowWorkspace } from '@/workspace/window';

const DIRECTIONS: SplitDirection[] = ['left', 'right', 'up', 'down'];

export function menuContext(host: MenuHost): MenuContext {
    const documentState = useDocument.getState();
    const ui = useUi.getState();
    const layout = documentState.layout;
    const free = freeViewFor(documentState);
    const room = (direction: 'right' | 'down'): boolean => layout !== null && free !== null && canSplit(layout, layout.focus, direction, free);
    const current = useProject.getState().current;
    const view = activeViewOf(documentState);
    const tabHost = focusedHost();

    return {
        host,
        apple: isApplePlatform(),
        workspace: windowWorkspace() !== null,
        folder: shownFolderOf(current) !== null,
        scratch: isScratchProject(current),
        view: view?.kind ?? null,
        cells: layout === null ? 0 : cellCount(layout),
        tabs: { hosted: tabHost !== null, count: tabHost?.count ?? 0, index: tabHost?.index ?? 0, splitOff: tabHost?.splitOff ?? false },
        split: { right: room('right'), down: room('down') },
        maximized: maximizedCell(layout, documentState.maximized) !== null,
        closesRight: layout !== null && cellsRightOf(layout, layout.focus) > 0,
        cellNeighbors: Object.fromEntries(
            DIRECTIONS.map((direction) => [direction, layout !== null && focusDirection(layout, direction) !== layout])
        ) as Record<SplitDirection, boolean>,
        viewsSteppable: viewStepTarget(1) !== null,
        panel: ui.panel.open ? ui.panel.kind : null,
        sidebar: ui.sidebarOpen,
        views: documentState.views.filter(isOpenableView).map(nameOf),
        releaseNotes: typeof desktop()?.releaseNotes === 'function',
        safeModeRestart: typeof desktop()?.restartInSafeMode === 'function' && !extensionsInSafeMode(),
        fullscreen: document.fullscreenElement !== null,
        keepAwake: host === 'desktop' && keepAwakeAvailable() ? keepAwakeChoice().keepAwake : null,
        settingsOpen: ui.settings.open,
        windows: host === 'desktop' && canOpenWindows(),
        localMachine: hasLocalMachine(),
        ...menuFactsOf()
    } as MenuContext;
}
