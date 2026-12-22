import {
    extensionViewInfo,
    isCanvasView,
    isHiddenCanvasView,
    isHiddenView,
    type ProjectCanvasView,
    type ProjectNode,
    type ProjectView
} from '@ruimte/contracts';
import type { WindowEvents } from '@/extensions/client-events';
import { nodeInfoOf, nodeInfosOfView, type NodeInfo } from '@/extensions/slots';
import { defaultCanvases, liveCanvas, liveCanvases } from '@/state/canvas';
import { useDocument } from '@/state/document';
import { nodesOfView } from '@/state/view-nodes';
import type { ViewInfo } from '../../../../packages/extension/project';

type PlaceEvent = 'node.added' | 'node.changed' | 'node.removed' | 'view.added' | 'view.changed' | 'view.removed';
type Tell = <Name extends PlaceEvent>(name: Name, event: WindowEvents[Name]) => void;

type Line = Pick<ProjectCanvasView['edges'][number], 'id' | 'from' | 'to'>;

/* A canvas as it was told of last, from its cell or from the document. */
interface Told {
    readonly nodes: Readonly<Record<string, ProjectNode>>;
    readonly edges: readonly Line[];
}

const NOTHING: Told = { nodes: {}, edges: [] };

function toldOf(view: ProjectCanvasView): Told {
    return { nodes: Object.fromEntries(nodesOfView(view).map((node) => [node.id, node])), edges: view.edges };
}

// A cell keeps more beside a node than the document does, so the two are held against each other by what is stored of one.
function sameNode(one: ProjectNode, other: ProjectNode): boolean {
    const stored = ({ kind, title, accent, x, y, w, h, path, url, body, raw }: ProjectNode): string =>
        JSON.stringify([kind, title, accent, x, y, w, h, path, url, body, raw]);

    return one === other || stored(one) === stored(other);
}

/* The nodes a line came to or went from. */
function relinked(before: readonly Line[], after: readonly Line[]): Set<string> {
    if (before === after) {
        return new Set();
    }

    const keyOf = ({ from, to }: Line): string => JSON.stringify([from, to]);
    const old = new Set(before.map(keyOf));
    const now = new Set(after.map(keyOf));

    return new Set([...before.filter((line) => !now.has(keyOf(line))), ...after.filter((line) => !old.has(keyOf(line)))].flatMap(({ from, to }) => [from, to]));
}

function shownCanvases(views: readonly ProjectView[]): ProjectCanvasView[] {
    return views.filter((view): view is ProjectCanvasView => isCanvasView(view) && !isHiddenCanvasView(view));
}

function viewsNow(): Map<string, ViewInfo> {
    const views = useDocument.getState().views.filter((view) => !isHiddenView(view));

    return new Map(views.map((view) => [view.id, extensionViewInfo(view)]));
}

/*
 * Tells of every node and view of the project in front that comes, changes or goes, whoever did it. A canvas on screen is told
 * from its cell, as a person drags, and any other from the document. A project that opens or closes is told as itself, never as
 * all of its nodes.
 */
export function followProjectNodes(tell: Tell): void {
    let canvases = new Map<string, Told>();
    let views = new Map<string, ViewInfo>();

    const seed = (): void => {
        views = viewsNow();
        canvases = new Map(
            shownCanvases(useDocument.getState().views).map((view) => {
                const live = liveCanvas(view.id);

                return [view.id, live?.viewId === view.id ? { nodes: live.nodes, edges: live.edges } : toldOf(view)];
            })
        );
    };

    const tellCanvas = (viewId: string, now: Told, infoOf: (id: string) => NodeInfo | undefined): void => {
        const before = canvases.get(viewId) ?? NOTHING;

        if (before.nodes === now.nodes && before.edges === now.edges) {
            return;
        }

        canvases.set(viewId, now);

        const moved = relinked(before.edges, now.edges);

        for (const [id, node] of Object.entries(now.nodes)) {
            const old = before.nodes[id];
            const name = old === undefined ? 'node.added' : moved.has(id) || !sameNode(old, node) ? 'node.changed' : null;
            const info = name === null ? undefined : infoOf(id);

            if (name !== null && info !== undefined) {
                tell(name, { node: info });
            }
        }

        for (const id of Object.keys(before.nodes)) {
            if (now.nodes[id] === undefined) {
                tell('node.removed', { node: { id } });
            }
        }
    };

    seed();

    defaultCanvases.subscribe((viewId, state) => {
        // A cell that fills, or a project that is swapped, is no change of anyone.
        if (state.viewId === viewId && !state.loading && !useDocument.getState().loading && canvases.has(viewId)) {
            tellCanvas(viewId, { nodes: state.nodes, edges: state.edges }, nodeInfoOf);
        }
    });
    useDocument.subscribe((state, previous) => {
        if (state.loading || (state.views === previous.views && !previous.loading)) {
            return;
        }

        if (previous.loading && !state.reloading) {
            seed();

            return;
        }

        const before = views;
        const live = new Set(liveCanvases().map(([viewId]) => viewId));

        views = viewsNow();

        for (const view of views.values()) {
            const old = before.get(view.id);

            if (old === undefined) {
                tell('view.added', { view });
            } else if (old.name !== view.name || old.kind !== view.kind || old.icon !== view.icon) {
                tell('view.changed', { view });
            }
        }

        const shown = shownCanvases(state.views);

        for (const view of shown) {
            if (!live.has(view.id)) {
                tellCanvas(view.id, toldOf(view), (id) => nodeInfosOfView(view).find((node) => node.id === id));
            } else if (!canvases.has(view.id)) {
                canvases.set(view.id, NOTHING);
            }
        }

        for (const viewId of canvases.keys()) {
            if (!shown.some((view) => view.id === viewId)) {
                tellCanvas(viewId, NOTHING, () => undefined);
                canvases.delete(viewId);
            }
        }

        for (const id of before.keys()) {
            if (!views.has(id)) {
                tell('view.removed', { view: { id } });
            }
        }
    });
}
