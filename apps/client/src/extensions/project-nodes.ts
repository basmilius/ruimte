import { extensionViewInfo, isCanvasView, isHiddenCanvasView, isHiddenView, refDifferences, type ProjectCanvasView } from '@ruimte/contracts';
import type { WindowEvents } from '@/extensions/client-events';
import { nodeInfosOfView, type NodeInfo } from '@/extensions/slots';
import { defaultCanvases, liveCanvas } from '@/state/canvas';
import { useDocument } from '@/state/document';
import type { ViewInfo } from '../../../../packages/extension/project';

type PlaceEvent = 'node.added' | 'node.changed' | 'node.removed' | 'view.added' | 'view.changed' | 'view.removed';
type Tell = <Name extends PlaceEvent>(name: Name, event: WindowEvents[Name]) => void;

export interface PlacesFollowed {
    /* Reads every node of the project too, which only a listener of one is worth. */
    followNodes(on: boolean): void;
    /*
     * Runs `tell` once the nodes and views that came or went in this turn were told, at once when there are none.
     * `changing` says that the change being told holds some itself, which the store may tell the others of later.
     */
    after(changing: boolean, tell: () => void): void;
    stop(): void;
}

/* What an extension reads of the nodes of one canvas, with what that was read from. */
interface CanvasRead {
    readonly from: readonly unknown[];
    readonly nodes: readonly NodeInfo[];
}

function shownViews(): ViewInfo[] {
    return useDocument
        .getState()
        .views.filter((view) => !isHiddenView(view))
        .map(extensionViewInfo);
}

/*
 * Tells of every view and, while asked to, every node of the project in front that comes, changes or goes, whoever did it. A
 * canvas on screen is read from its cell, as a person drags, and any other from the document. A project that opens or closes is
 * told as itself, never as all of its nodes.
 */
export function followProjectPlaces(tell: Tell): PlacesFollowed {
    let views: ViewInfo[] = [];
    let nodes: NodeInfo[] = [];
    let canvases = new Map<string, CanvasRead>();
    let stopCanvases: (() => void) | null = null;
    let due = false;
    let stopped = false;
    let waiting: (() => void)[] = [];

    // Read again only where something changed, since a drag comes here on every frame and a project has many canvases.
    const readCanvas = (view: ProjectCanvasView): CanvasRead => {
        const live = liveCanvas(view.id);
        const from = live?.viewId === view.id ? [live.nodes, live.order, live.edges, live.hidden] : [view];
        const known = canvases.get(view.id);

        return known !== undefined && known.from.length === from.length && known.from.every((each, i) => each === from[i])
            ? known
            : { from, nodes: nodeInfosOfView(view) };
    };
    const readNodes = (): void => {
        const shown = useDocument.getState().views.filter((view): view is ProjectCanvasView => isCanvasView(view) && !isHiddenCanvasView(view));

        canvases = new Map(shown.map((view) => [view.id, readCanvas(view)]));
        nodes = [...canvases.values()].flatMap((canvas) => canvas.nodes);
    };
    const read = (): void => {
        views = shownViews();

        if (stopCanvases !== null) {
            readNodes();
        }
    };

    const compare = (): void => {
        const before = { views, nodes };

        read();

        const changedViews = refDifferences(before.views, views);
        const changedNodes = refDifferences(before.nodes, nodes);

        changedViews.added.forEach((view) => tell('view.added', { view }));
        changedViews.changed.forEach((view) => tell('view.changed', { view }));
        changedNodes.added.forEach((node) => tell('node.added', { node }));
        changedNodes.changed.forEach((node) => tell('node.changed', { node }));
        changedNodes.removed.forEach(({ id }) => tell('node.removed', { node: { id } }));
        changedViews.removed.forEach(({ id }) => tell('view.removed', { view: { id } }));
    };
    const finishTurn = (): void => {
        due = false;

        if (!stopped && !useDocument.getState().loading) {
            compare();
        }

        const told = waiting;

        waiting = [];
        told.forEach((each) => each());
    };
    // Once whoever changed it is done: a move writes the canvas a node leaves and the one it comes to one after the other.
    const compareSoon = (): void => {
        if (!due) {
            due = true;
            queueMicrotask(finishTurn);
        }
    };

    read();

    const stopDocument = useDocument.subscribe((state, previous) => {
        if (previous.loading && !state.loading && !state.reloading) {
            read();
        } else if (!state.loading && (state.views !== previous.views || previous.loading)) {
            compareSoon();
        }
    });
    const followCanvases = (): (() => void) =>
        defaultCanvases.subscribe((viewId, state, previous) => {
            // A pan or a selection is no change of a node, and a canvas hears one on every frame.
            const same = state.nodes === previous.nodes && state.order === previous.order && state.edges === previous.edges && state.hidden === previous.hidden;

            // A cell that fills is no change of anyone.
            if (state.viewId === viewId && !state.loading && !same) {
                compareSoon();
            }
        });
    const followNodes = (on: boolean): void => {
        if (on === (stopCanvases !== null)) {
            return;
        }

        if (on) {
            stopCanvases = followCanvases();
            readNodes();

            return;
        }

        stopCanvases?.();
        stopCanvases = null;
        canvases = new Map();
        nodes = [];
    };

    return {
        followNodes,
        after(changing, run) {
            if (!due && !changing) {
                run();

                return;
            }

            waiting.push(run);
            compareSoon();
        },
        stop() {
            stopped = true;
            stopDocument();
            followNodes(false);
        }
    };
}
