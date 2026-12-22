import {
    canvasTextProblem,
    isCanvasView,
    isHiddenCanvasView,
    MAX_CANVAS_NODES,
    nodeDataProblem,
    storedPathOf,
    type NodeAccent,
    type ProjectView
} from '@ruimte/contracts';
import i18next from 'i18next';
import { toWorld } from '@/canvas-model/math';
import { askHost } from '@/extensions/host/host-dialog-state';
import { callMachine, callMachineSaved, performed, type ProjectCallHost, type WindowCalls } from '@/extensions/host/project/calls';
import { assertScope, callScope, currentProjectId, projectFolder } from '@/extensions/host/project/scope';
import { Refused } from '@/extensions/host/refused';
import { nodeInfosOfView, withoutAgents } from '@/extensions/slots';
import { revealNode } from '@/project/views';
import { canvasOfNode, focusedCanvas, liveCanvas, type CanvasNode, type CanvasState } from '@/state/canvas';
import { useDocument } from '@/state/document';
import { useContributions } from '@/state/extension-registry';
import { canvasIn, weighItemsMove } from '@/state/moved-items';
import { nodesOfView } from '@/state/view-nodes';
import type * as PublicClient from '../../../../../../packages/extension/client';

type NodeRef = PublicClient.NodeRef;
type NodePlace = PublicClient.NodePlace;

const ARRANGE_GAP = 40;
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

/*
 * The canvas on screen a new node goes on, or null for one no cell of this window shows, which the machine writes: a canvas on
 * screen holds changes the machine does not have yet, and there a person can undo what the extension made.
 */
function canvasFor({ near, view }: NodePlace = {}): CanvasState | null {
    const beside = near?.[0]?.id;
    const holding = beside === undefined ? null : canvasIdOf(beside);

    currentProjectId();

    if (beside !== undefined && (holding === null || (view !== undefined && view.id !== holding))) {
        throw notOnCanvas(beside);
    }

    const viewId = view?.id ?? holding;

    if (viewId === null) {
        return canvasInFront();
    }

    if (!canvases().some((each) => each.id === viewId)) {
        throw new Refused('no-canvas', `${viewId} is no canvas of this project`);
    }

    return onScreen(viewId);
}

function onScreen(viewId: string): CanvasState | null {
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
        'canvas.setColor': async (node, color) => {
            const held = holdingOnScreen(node);

            if (held === null) {
                await callMachineSaved(id, 'canvas.setColor', [node, color]);

                return;
            }

            if (held.node.kind === 'unknown') {
                throw new Refused('refused', `${node.id} draws its own look, so it takes no color`);
            }

            held.canvas.setNodeColor(node.id, color);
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
            currentProjectId();

            const ids = items.map((item) => item.id);
            const source = useDocument
                .getState()
                .exportViews()
                .filter(isCanvasView)
                .find((each): boolean => [...each.nodes, ...each.texts].some((item) => item.id === ids[0]) && !isHiddenCanvasView(each));

            if (source === undefined) {
                throw notOnCanvas(ids[0]!);
            }

            if (!canvases().some((each) => each.id === view.id)) {
                throw new Refused('no-canvas', `${view.id} is no canvas of this project`);
            }

            if (source.id === view.id) {
                throw new Refused('refused', `These already stand on ${view.id}`);
            }

            if (onScreen(source.id) === null && onScreen(view.id) === null) {
                await callMachineSaved(id, 'canvas.moveToView', [items, view, options]);

                return;
            }

            await moveOnScreen(source.id, ids, view.id, options?.dropLines === true);
        },
        'canvas.createNote': (text, options) => {
            assertCanvasText(text);

            const canvas = canvasFor(options);

            if (canvas === null) {
                return callMachine(id, 'canvas.createNote', [text, options]) as Promise<NodeRef>;
            }

            const created = createdNode(
                withRoom(canvas).addNode('note', besideNode(canvas, options?.near?.[0]?.id), options?.title === undefined ? {} : { title: options.title })
            );

            canvas.updateNode(created.id, { body: text });

            if (options?.color !== undefined) {
                canvas.setNodeColor(created.id, options.color satisfies NodeAccent);
            }

            return created;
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
                return callMachine(id, 'canvas.createFile', [path, options]) as Promise<NodeRef>;
            }

            return createdNode(withRoom(canvas).addNode('file', besideNode(canvas, options?.near?.[0]?.id), { path: storedPathOf(folder, full) }));
        },
        'canvas.createBrowser': (url, options) => {
            const canvas = canvasFor(options);

            return canvas === null
                ? (callMachine(id, 'canvas.createBrowser', [url, options]) as Promise<NodeRef>)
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
                return callMachine(id, 'canvas.createNode', [type, { ...options, title, data, dataVersion }]) as Promise<NodeRef>;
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
                await callMachine(id, 'canvas.update', [node, patch]);

                return;
            }

            const { canvas, node: current } = held;
            const { title, x, y, width, height, data, dataVersion } = patch;

            if (data !== undefined && rawOf(current).extension !== id) {
                throw new Refused('refused', `${node.id} is no node of ${id}, so its data is not its to write`);
            }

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

            if (x !== undefined || y !== undefined || width !== undefined || height !== undefined) {
                canvas.resizeNode(node.id, { x: x ?? current.x, y: y ?? current.y, w: width ?? current.w, h: height ?? current.h });
            }
        },
        'canvas.writeNote': async (node, text) => {
            assertCanvasText(text);

            const held = holdingOnScreen(node);

            if (held === null) {
                await callMachine(id, 'canvas.writeNote', [node, text]);

                return;
            }

            if (held.node.kind !== 'note') {
                throw new Refused('refused', `${node.id} is no note`);
            }

            held.canvas.updateNode(node.id, { body: text });
        },
        'canvas.arrange': (nodes, layout) => {
            const canvas = canvasInFront();
            const placed = nodes.flatMap((node) => canvas.nodes[node.id] ?? []);
            const first = placed[0];

            if (first === undefined) {
                throw new Refused('not-found', 'None of these nodes is on the canvas in front');
            }

            const columns = layout === 'row' ? placed.length : layout === 'column' ? 1 : Math.ceil(Math.sqrt(placed.length));
            const width = Math.max(...placed.map((node) => node.w));
            const height = Math.max(...placed.map((node) => node.h));

            placed.forEach((node, index) => {
                canvas.resizeNode(node.id, {
                    x: first.x + (index % columns) * (width + ARRANGE_GAP),
                    y: first.y + Math.floor(index / columns) * (height + ARRANGE_GAP),
                    w: node.w,
                    h: node.h
                });
            });
        },
        'canvas.group': (nodes) => {
            const groupId = withRoom(canvasInFront()).groupSelection(nodes.map((node) => node.id));

            if (groupId === null) {
                throw new Refused('refused', 'These nodes make no group on the canvas in front');
            }

            return { id: groupId };
        },
        'canvas.link': async (from, to) => {
            const held = holdingOnScreen(from);

            if (held === null) {
                await callMachine(id, 'canvas.link', [from, to]);

                return;
            }

            if (held.canvas.nodes[to.id] === undefined) {
                throw notOnCanvas(to.id);
            }

            held.canvas.addEdge(from.id, to.id);
        },
        'canvas.unlink': async (from, to) => {
            const held = holdingOnScreen(from);

            if (held === null) {
                await callMachine(id, 'canvas.unlink', [from, to]);

                return;
            }

            const between = (one: string, other: string) => held.canvas.edges.find((edge) => edge.from === one && edge.to === other);
            const edge = between(from.id, to.id) ?? between(to.id, from.id);

            if (edge !== undefined) {
                held.canvas.removeEdge(edge.id);
            }
        }
    };
}

/* What of the canvas in front only a window has: what it selects and shows, and a person who confirms. */
export function canvasAreas({ name, settle, whileLive, assertLive }: ProjectCallHost): Pick<typeof PublicClient.canvas, 'remove' | 'select' | 'reveal'> {
    return {
        // A person confirms, as anywhere a node goes away.
        remove: (nodes) =>
            settle('canvas.remove', async () => {
                const canvas = canvasInFront();
                const words = { count: nodes.length, extension: name };
                const asked = await askHost({
                    title: i18next.t('shell:extensions.removeNodes.title', words),
                    body: i18next.t('shell:extensions.removeNodes.body', words),
                    danger: true
                });

                // A person who said yes to a load that went meanwhile removes nothing for it.
                assertLive();

                if (asked === null) {
                    return false;
                }

                canvas.select(nodes.map((node) => node.id));
                canvas.deleteSelected();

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
