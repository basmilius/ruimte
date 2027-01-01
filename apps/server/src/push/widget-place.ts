import type { IndexedPlace } from '../projects/project-index.ts';
import { shownAbove, type ShownAboveDeps } from './node-title.ts';
import type { WidgetPlace } from './widget-state.ts';

interface WidgetPlaceDeps extends ShownAboveDeps {
    locate(id: string): IndexedPlace | null;
}

/* Where a phone finds a node: an agent nobody can open stands under the chat that shows it. */
export function widgetPlaceOf(deps: WidgetPlaceDeps, nodeId: string): WidgetPlace | null {
    const shown = deps.shows(nodeId) ? nodeId : shownAbove(deps, nodeId);
    const place = shown === null ? null : deps.locate(shown);

    return shown === null || place === null ? null : { nodeId: shown, projectId: place.projectId, viewId: place.canvasId ?? shown };
}
