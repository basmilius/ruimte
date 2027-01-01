import {
    arrangeRects,
    canvasTextProblem,
    extensionTextsOf,
    isCanvasView,
    isHiddenCanvasView,
    MAX_CANVAS_NODES,
    nodeDataConflict,
    nodeDataProblem,
    nodeDataVersion,
    storedPathOf,
    type NodeAccent,
    type ProjectCanvasView,
    type ProjectView
} from '@ruimte/contracts';
import i18next from 'i18next';
import { toWorld } from '@/canvas-model/math';
import { askHost } from '@/extensions/host/host-dialog-state';
import { callMachineSaved, performed, type ProjectCallHost, type WindowCalls } from '@/extensions/host/project/calls';
import { assertScope, callScope, currentProjectId, projectFolder } from '@/extensions/host/project/scope';
import { Refused } from '@/extensions/host/refused';
import { nodeInfosOfView, withoutAgents } from '@/extensions/slots';
import { revealNode } from '@/project/views';
import { canvasOfNode, focusedCanvas, liveCanvas, type CanvasNode, type CanvasState } from '@/state/canvas';
import { carriedByGroups } from '@/state/canvas-model';
import { useDocument } from '@/state/document';
import { useContributions } from '@/state/extension-registry';
import { canvasIn, weighItemsMove } from '@/state/moved-items';
import { nodesOfView } from '@/state/view-nodes';
import type * as PublicClient from '../../../../../../packages/extension/client';

type NodeRef = PublicClient.NodeRef;
type NodePlace = PublicClient.NodePlace;

const BESIDE_GAP = 240;
// What runs in these belongs to their id, and a kind this Ruimte only keeps may hold something that does too.
const KEPT_TO_ONE: ReadonlySet<CanvasNode['kind']> = new Set(['terminal', 'chat', 'design', 'unknown']);

/* The canvas a new node goes on. A view that is no canvas reads a blank store without a view, which saves nothing. */
export function canvasInFront(): CanvasState {
    currentProjectId();

    const canvas = focusedCanvas().getState();

    if (canvas.viewId === null) {
        throw new Refused('no-canvas', 'This needs a canvas in front');
    }

    return canvas;
}

export function createdNode(nodeId: string | null): NodeRef {
    if (nodeId === null) {
        throw new Refused('no-canvas', 'This needs a canvas in front');
    }

    return { id: nodeId };
}

/* Where a new node goes: right of the one it is about, as a person would drag it. */
export function besideNode(canvas: CanvasState, nodeId: string | undefined): { x: number; y: number } {
    const anchor = nodeId === undefined ? undefined : canvas.nodes[nodeId];

    return anchor === undefined ? { x: 0, y: 0 } : { x: anchor.x + anchor.w + BESIDE_GAP, y: anchor.y + anchor.h / 2 };
}

/* The canvases an extension reaches: every one but the canvas kept for the nodes of another machine. */
function canvases(): ProjectView[] {
    return useDocument.getState().views.filter((view) => isCanvasView(view) && !isHiddenCanvasView(view));
}

/* The canvas of the project a node stands on, on screen or not. */
export function canvasIdOf(nodeId: string): string | null {
    return canvases().find((view) => nodesOfView(view).some((node) => node.id === nodeId))?.id ?? null;
}

/* The canvas a place names, or null where it names none. A place that is not there is refused, never swapped for another. */
function namedCanvasId({ near, view }: NodePlace): string | null {
    const beside = near?.[0]?.id;
    const holding = beside === undefined ? null : canvasIdOf(beside);

    currentProjectId();

    if (view !== undefined && !canvases().some((each) => each.id === view.id)) {
        throw new Refused('no-canvas', `${view.id} is no canvas of this project`);
    }

    if (beside !== undefined && (holding === null || (view !== undefined && view.id !== holding))) {
        throw notOnCanvas(beside);
    }

    return view?.id ?? holding;
}

/* The canvas a chat or a terminal goes on: the one its place names, else the one in front. Null for a view of its own, with no canvas in front. */
export function agentCanvasId(place: NodePlace): string | null {
    const named = namedCanvasId(place);

    if (named !== null) {
        return named;
    }

    const { activeViewId } = useDocument.getState();

    return canvases().some((view) => view.id === activeViewId) ? activeViewId : null;
}

/*
 * The canvas on screen a new node goes on, or null for one no cell of this window shows, which the machine writes: a canvas on
 * screen holds changes the machine does not have yet, and there a person can undo what the extension made.
 */
function canvasFor(place: NodePlace = {}): CanvasState | null {
    const viewId = namedCanvasId(place);

    return viewId === null ? canvasInFront() : onScreen(viewId);
}

export function onScreen(viewId: string): CanvasState | null {
    const canvas = liveCanvas(viewId);

    return canvas?.viewId === viewId ? canvas : null;
}

function notOnCanvas(nodeId: string): Refused {
    return new Refused('not-found', `No node ${nodeId} on a canvas of this project`);
}

/* The canvas on screen that holds a node, or null for one off screen. A node on no canvas at all is `not-found`. */
function holdingOnScreen(node: NodeRef): { canvas: CanvasState; node: CanvasNode } | null {
    currentProjectId();

    const canvas = canvasOfNode(node.id)?.getState();
    const found = canvas?.nodes[node.id];

    if (canvas !== undefined && found !== undefined) {
        return { canvas, node: found };
    }

    if (canvasIdOf(node.id) === null) {
        throw notOnCanvas(node.id);
    }

    return null;
}

/* The canvases with what this window has on them, or the one a read names. */
function canvasesNamed(view: PublicClient.ViewRef | undefined): ProjectCanvasView[] {
    currentProjectId();

    if (view !== undefined && !canvases().some((each) => each.id === view.id)) {
        throw new Refused('no-canvas', `${view.id} is no canvas of this project`);
    }

    return useDocument
        .getState()
        .exportViews()
        .filter(isCanvasView)
        .filter((each): boolean => (view === undefined || each.id === view.id) && !isHiddenCanvasView(each));
}

/* The one canvas all of these stand on, as the machine holds them to one. */
function sharedCanvasId(ids: readonly string[], canvasOf: (id: string) => string | null): string {
    const viewIds = ids.map((id) => {
        const viewId = canvasOf(id);

        if (viewId === null) {
            throw notOnCanvas(id);
        }

        return viewId;
    });
    const [viewId] = viewIds;

    if (viewId === undefined) {
        throw new Refused('refused', 'Name at least one node');
    }

    const elsewhere = viewIds.findIndex((each) => each !== viewId);

    if (elsewhere !== -1) {
        throw new Refused('refused', `${ids[elsewhere]} is on another canvas than ${ids[0]}`);
    }

    return viewId;
}

/* Nodes that go together, and their canvas, null when it is not on screen. */
function together(nodes: readonly NodeRef[]): { canvas: CanvasState | null; ids: string[] } {
    currentProjectId();

    const ids = [...new Set(nodes.map((node) => node.id))];

    return { canvas: onScreen(sharedCanvasId(ids, canvasIdOf)), ids };
}

function rawOf(node: Pick<CanvasNode, 'raw'>): { extension?: unknown; type?: unknown; title?: unknown; data?: unknown; dataVersion?: unknown } {
    return (node.raw ?? {}) as { extension?: unknown; type?: unknown; title?: unknown; data?: unknown; dataVersion?: unknown };
}

function assertNodeData(data: unknown): void {
    const problem = data === undefined ? null : nodeDataProblem(data);

    if (problem !== null) {
        throw new Refused('limit', problem);
    }
}

function assertCanvasText(text: string): void {
    const problem = canvasTextProblem(text);

    if (problem !== null) {
        throw new Refused('limit', problem);
    }
}

/* The canvas, once there is room for `adding` more nodes on it, as the machine holds every other writer to. */
function withRoom(canvas: CanvasState, adding = 1): CanvasState {
    if (Object.keys(canvas.nodes).length + adding > MAX_CANVAS_NODES) {
        throw new Refused('limit', `A canvas holds at most ${MAX_CANVAS_NODES} nodes`);
    }

    return canvas;
}

/* A person who locked what stands on a canvas on screen keeps it there. */
function assertMovable(canvas: CanvasState): void {
    if (canvas.locks.move) {
        throw new Refused('refused', 'The person locked what stands on this canvas in its place');
    }
}

/* A size as a step the person can undo. One they are dragging themselves keeps the step they began. */
function resizeOnScreen(nodeId: string, size: { w: number; h: number }): void {
    const canvas = canvasOfNode(nodeId)?.getState();
    const node = canvas?.nodes[nodeId];

    if (canvas === undefined || node === undefined) {
        return;
    }

    const dragging = canvas.resizing !== null;

    if (!dragging) {
        canvas.setResizing(nodeId);
    }

    canvas.resizeNode(nodeId, { x: node.x, y: node.y, ...size });

    if (!dragging) {
        canvas.setResizing(null);
    }
}

/* Where a text goes: level with the top of the node it is about, else in the middle of what the person sees. */
function textCorner(canvas: CanvasState, nodeId: string | undefined): { x: number; y: number } {
    const anchor = nodeId === undefined ? undefined : canvas.nodes[nodeId];

    return anchor === undefined
        ? toWorld(canvas.camera, { x: canvas.viewport.w / 2, y: canvas.viewport.h / 2 })
        : { x: anchor.x + anchor.w + BESIDE_GAP, y: anchor.y };
}

/*
 * A move this window makes, so a person can undo it. What the dialog of a person's own move asks about is refused here in the
 * words the machine has for it, and never which of the two canvases is shared.
 */
async function moveOnScreen(sourceId: string, ids: string[], targetId: string, dropLines: boolean): Promise<void> {
    const { shared, exportViews } = useDocument.getState();
    const views = exportViews();
    const weighed = weighItemsMove(views, shared, sourceId, ids, { viewId: targetId });
    const target = canvasIn(views, targetId);

    if (weighed === null || target === null) {
        throw new Refused('not-found', 'Some of these are not on the canvas the first one is on');
    }

    if (target.nodes.length + weighed.move.nodeIds.length > MAX_CANVAS_NODES) {
        throw new Refused('limit', `A canvas holds at most ${MAX_CANVAS_NODES} nodes`);
    }

    if (weighed.effects.sharing !== null) {
        throw new Refused('refused', 'Only a person moves these between those two canvases');
    }

    if (weighed.move.droppedEdges.length > 0 && !dropLines) {
        throw new Refused('refused', `This move cuts ${weighed.move.droppedEdges.length} lines to what stays; pass dropLines to move without them`);
    }

    await performed('canvas.moveToView', { viewId: sourceId, ids, targetViewId: targetId, newViewName: null });
}

export function canvasCalls(host: ProjectCallHost): WindowCalls<'canvas'> {
    const { id, name, may, checkOnMachine } = host;

    return {
        // From this window rather than the machine, which has a change only once the window saved it.
        'canvas.nodes': (options) => {
            const view = options?.view;

            currentProjectId();

            if (view !== undefined && !canvases().some((each) => each.id === view.id)) {
                throw new Refused('no-canvas', `${view.id} is no canvas of this project`);
            }

            const nodes = canvases()
                .filter((each) => view === undefined || each.id === view.id)
                .flatMap(nodeInfosOfView);

            return may('agents.status') ? nodes : withoutAgents(nodes);
        },
        'canvas.texts': (options) => canvasesNamed(options?.view).flatMap(extensionTextsOf),
        'canvas.ownNodes': (options) => {
            currentProjectId();

            return canvases().flatMap((view) =>
                nodesOfView(view).flatMap((node) => {
                    const { extension, type, title, data, dataVersion } = rawOf(node);

                    return extension !== id || typeof type !== 'string' || (options?.type !== undefined && options.type !== type)
                        ? []
                        : [
                              {
                                  id: node.id,
                                  type,
                                  title: typeof title === 'string' ? title : node.title,
                                  data: data ?? null,
                                  dataVersion: typeof dataVersion === 'number' ? dataVersion : 1,
                                  version: nodeDataVersion(data),
                                  view: { id: view.id }
                              }
                          ];
                })
            );
        },
        'canvas.createText': (text, options) => {
            assertCanvasText(text);

            const canvas = canvasFor(options);

            if (canvas === null) {
                return callMachineSaved(id, 'canvas.createText', [text, options]) as Promise<PublicClient.TextRef>;
            }

            const textId = canvas.addText(textCorner(canvas, options?.near?.[0]?.id));

            canvas.updateText(textId, text);
            canvas.setEditingText(null);

            return { id: textId };
        },
        'canvas.updateText': async (text, patch) => {
            assertCanvasText(patch.text ?? '');

            const holding = canvasesNamed(undefined).find((view) => view.texts.some((each) => each.id === text.id));

            if (holding === undefined) {
                throw new Refused('not-found', `No text ${text.id} on a canvas of this project`);
            }

            const canvas = onScreen(holding.id);

            if (canvas === null) {
                await callMachineSaved(id, 'canvas.updateText', [text, patch]);

                return;
            }

            if (patch.x !== undefined || patch.y !== undefined) {
                assertMovable(canvas);
            }

            const { color, ...rest } = patch;
            const given = Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined));

            canvas.changeText(text.id, { ...given, ...(color === undefined ? {} : { color: color ?? undefined }) });
        },
        'canvas.duplicate': (node) => {
            const held = holdingOnScreen(node);

            if (held === null) {
                return callMachineSaved(id, 'canvas.duplicate', [node]) as Promise<NodeRef>;
            }

            if (KEPT_TO_ONE.has(held.node.kind)) {
                throw new Refused('refused', `${node.id} is a ${held.node.kind} node, and what is in it goes with that node alone`);
            }

            withRoom(held.canvas).duplicateNode(node.id);

            // The copy is what the canvas selects, as it does for a person.
            return createdNode(canvasOfNode(node.id)?.getState().selection[0] ?? null);
        },
        'canvas.moveToView': async (items, view, options) => {
            const ids = items.map((item) => item.id);
            const reached = canvasesNamed(undefined);
            const sourceId = sharedCanvasId(
                ids,
                (itemId) => reached.find((each) => [...each.nodes, ...each.texts].some((item) => item.id === itemId))?.id ?? null
            );

            if (!reached.some((each) => each.id === view.id)) {
                throw new Refused('no-canvas', `${view.id} is no canvas of this project`);
            }

            if (sourceId === view.id) {
                throw new Refused('refused', `These already stand on ${view.id}`);
            }

            if (onScreen(sourceId) === null && onScreen(view.id) === null) {
                await callMachineSaved(id, 'canvas.moveToView', [items, view, options]);

                return;
            }

            await moveOnScreen(sourceId, ids, view.id, options?.dropLines === true);
        },
        'canvas.createNote': (text, options) => {
            assertCanvasText(text);

            const canvas = canvasFor(options);

            if (canvas === null) {
                return callMachineSaved(id, 'canvas.createNote', [text, options]) as Promise<NodeRef>;
            }

            const { title, color } = options ?? {};
            let nodeId: string | null = null;

            withRoom(canvas).asOneStep(() => {
                nodeId = canvas.addNode('note', besideNode(canvas, options?.near?.[0]?.id), title === undefined ? {} : { title });

                if (nodeId !== null) {
                    canvas.updateNode(nodeId, { body: text });

                    if (color !== undefined) {
                        canvas.setNodeColor(nodeId, color satisfies NodeAccent);
                    }
                }
            });

            return createdNode(nodeId);
        },
        'canvas.createFile': async (path, options) => {
            const scope = callScope();
            const folder = projectFolder();
            // Its file node hands a file viewer the text, so it holds to the project as `files.open` does.
            const { full, kind } = await checkOnMachine(scope.link, path);

            if (kind !== 'file') {
                throw new Refused(kind === 'missing' ? 'not-found' : 'refused', `${path} is ${kind === 'missing' ? 'not there' : 'a folder'}`);
            }

            assertScope(scope);

            const canvas = canvasFor(options);

            if (canvas === null) {
                return callMachineSaved(id, 'canvas.createFile', [path, options]) as Promise<NodeRef>;
            }

            return createdNode(withRoom(canvas).addNode('file', besideNode(canvas, options?.near?.[0]?.id), { path: storedPathOf(folder, full) }));
        },
        'canvas.createBrowser': (url, options) => {
            const canvas = canvasFor(options);

            return canvas === null
                ? (callMachineSaved(id, 'canvas.createBrowser', [url, options]) as Promise<NodeRef>)
                : createdNode(withRoom(canvas).addNode('browser', besideNode(canvas, options?.near?.[0]?.id), { url }));
        },
        'canvas.createNode': (type, options) => {
            const contribution = useContributions.getState().extensionNodes.find((node) => node.id === `${id}/${type}`);

            // A type the extension never defined is its own mistake, as a wrong argument is.
            if (contribution === undefined) {
                throw new TypeError(`${name} has no node ${type}`);
            }

            assertNodeData(options?.data);

            const canvas = canvasFor(options);
            const title = options?.title ?? contribution.title;
            const data = options?.data ?? contribution.initialData;
            const dataVersion = options?.dataVersion ?? contribution.dataVersion;

            if (canvas === null) {
                return callMachineSaved(id, 'canvas.createNode', [type, { ...options, title, data, dataVersion }]) as Promise<NodeRef>;
            }

            const beside = options?.near?.[0]?.id;

            return createdNode(
                withRoom(canvas).addExtensionNode(
                    id,
                    type,
                    title,
                    contribution.size,
                    data,
                    dataVersion,
                    beside === undefined ? undefined : besideNode(canvas, beside)
                )
            );
        },
        'canvas.update': async (node, patch) => {
            assertNodeData(patch.data);

            const held = holdingOnScreen(node);

            if (held === null) {
                await callMachineSaved(id, 'canvas.update', [node, patch]);

                return;
            }

            const { canvas, node: current } = held;
            const { title, x, y, width, height, color, data, dataVersion, version } = patch;
            const raw = rawOf(current);

            if ((data !== undefined || version !== undefined) && raw.extension !== id) {
                throw new Refused('refused', `${node.id} is no node of ${id}, so its data is not its to write`);
            }

            const conflict = nodeDataConflict(node.id, raw.data, version);

            if (conflict !== null) {
                throw new Refused('conflict', conflict);
            }

            if (color !== undefined && current.kind === 'unknown') {
                throw new Refused('refused', `${node.id} draws its own look, so it takes no color`);
            }

            const moves = x !== undefined || y !== undefined;
            const resizes = width !== undefined || height !== undefined;

            if (moves) {
                assertMovable(canvas);
            }

            if (resizes && canvas.locks.resize) {
                throw new Refused('refused', 'The person locked the size of what stands on this canvas');
            }

            canvas.asOneStep(() => {
                // A node of an extension is kept as `unknown`, which `renameNode` leaves alone; its title lives in `raw`.
                if (current.kind === 'unknown' && (title !== undefined || data !== undefined)) {
                    canvas.updateExtensionNode(node.id, {
                        ...(title === undefined ? {} : { title }),
                        ...(data === undefined ? {} : { data }),
                        ...(data === undefined || dataVersion === undefined ? {} : { dataVersion })
                    });
                } else if (title !== undefined) {
                    canvas.renameNode(node.id, title);
                }

                if (resizes) {
                    resizeOnScreen(node.id, { w: width ?? current.w, h: height ?? current.h });
                }

                // Apart from the size, which a person can lock on its own, and with what a group holds.
                if (moves) {
                    canvas.placeNodes({ [node.id]: { x: x ?? current.x, y: y ?? current.y } });
                }

                if (color !== undefined) {
                    canvas.setNodeColor(node.id, color);
                }
            });
        },
        'canvas.writeNote': async (node, text) => {
            assertCanvasText(text);

            const held = holdingOnScreen(node);

            if (held === null) {
                await callMachineSaved(id, 'canvas.writeNote', [node, text]);

                return;
            }

            if (held.node.kind !== 'note') {
                throw new Refused('refused', `${node.id} is no note`);
            }

            held.canvas.updateNode(node.id, { body: text });
        },
        'canvas.arrange': async (nodes, layout) => {
            const { canvas, ids } = together(nodes);

            if (canvas === null) {
                await callMachineSaved(id, 'canvas.arrange', [nodes, layout]);

                return;
            }

            assertMovable(canvas);

            const holder = ids.find((each) => {
                const held = carriedByGroups(canvas.nodes, canvas.texts, [each], canvas.lines);

                return ids.some((other) => held.has(other));
            });

            if (holder !== undefined) {
                throw new Refused('refused', `${holder} is a group and takes along what it holds; name the group or its nodes`);
            }

            const rects = arrangeRects(
                ids.map((each) => canvas.nodes[each]!),
                layout
            );

            canvas.placeNodes(Object.fromEntries(ids.map((each, index) => [each, rects[index]!])));
        },
        'canvas.group': (nodes) => {
            const { canvas, ids } = together(nodes);

            if (canvas === null) {
                return callMachineSaved(id, 'canvas.group', [nodes]) as Promise<NodeRef>;
            }

            const groupId = withRoom(canvas).groupSelection(ids);

            if (groupId === null) {
                throw new Refused('refused', 'These nodes make no group');
            }

            return { id: groupId };
        },
        'canvas.link': async (from, to) => {
            const held = holdingOnScreen(from);

            if (held === null) {
                await callMachineSaved(id, 'canvas.link', [from, to]);

                return;
            }

            if (held.canvas.nodes[to.id] === undefined) {
                throw notOnCanvas(to.id);
            }

            // A line that is there already is what was asked for.
            if (held.canvas.addEdge(from.id, to.id) === null && !held.canvas.edges.some((edge) => edge.from === from.id && edge.to === to.id)) {
                throw new Refused('refused', 'No line goes from a node to itself, or to or from a folded one');
            }
        },
        'canvas.unlink': async (from, to) => {
            const held = holdingOnScreen(from);

            if (held === null) {
                await callMachineSaved(id, 'canvas.unlink', [from, to]);

                return;
            }

            const edges = held.canvas.edges.filter((edge) => (edge.from === from.id && edge.to === to.id) || (edge.from === to.id && edge.to === from.id));

            if (edges.length > 0) {
                held.canvas.removeEdges(edges.map((edge) => edge.id));
            }
        }
    };
}

/* What of the canvas in front only a window has: what it selects and shows, and a person who confirms. */
export function canvasAreas({ name, settle, whileLive, assertLive }: ProjectCallHost): Pick<typeof PublicClient.canvas, 'remove' | 'select' | 'reveal'> {
    return {
        // A person confirms, as anywhere a node goes away.
        remove: (items) =>
            settle('canvas.remove', async () => {
                const scope = callScope();
                const canvas = canvasInFront();
                const ids = [...new Set(items.map((item) => item.id))].filter((id) => canvas.nodes[id] !== undefined || canvas.texts[id] !== undefined);

                if (ids.length === 0) {
                    throw new Refused('not-found', 'None of these is on the canvas in front');
                }

                const words = { count: ids.length, extension: name };
                const asked = await askHost({
                    title: i18next.t(
                        ids.some((id) => canvas.texts[id] !== undefined) ? 'shell:extensions.removeNodes.items' : 'shell:extensions.removeNodes.title',
                        words
                    ),
                    body: i18next.t('shell:extensions.removeNodes.body', words),
                    confirm: i18next.t('common:action.remove'),
                    danger: true
                });

                // A person who said yes to a load that went meanwhile, or in another project, removes nothing for it.
                assertLive();
                assertScope(scope);

                if (asked === null) {
                    return false;
                }

                // Read again, since the canvas in front may be another one, or no longer hold what the question counted.
                const now = canvasInFront();

                if (now.viewId !== canvas.viewId || ids.some((id) => now.nodes[id] === undefined && now.texts[id] === undefined)) {
                    throw new Refused('conflict', 'The canvas changed while the person was asked');
                }

                now.select(ids);
                now.deleteSelected();

                return true;
            }),
        select: whileLive((nodes) => {
            focusedCanvas()
                .getState()
                .select(nodes.map((node) => node.id));
        }),
        reveal: whileLive((target) => {
            revealNode(target.id);
        })
    };
}
